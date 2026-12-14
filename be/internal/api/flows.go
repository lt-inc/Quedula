package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/lt-inc/naebalus/be/internal/model"
	"github.com/lt-inc/naebalus/be/internal/rules"
	"github.com/lt-inc/naebalus/be/internal/store"
)

type flowConfig struct {
	Name, Source, Privacy, Zone string
	Account                     uuid.UUID
	Slots                       []string
	Days                        []int
	Kids                        *bool
	Review                      bool
}

func (s *Server) flows(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var out json.RawMessage
	_, api := publicPublishingRequest(r)
	err := s.store.Pool.QueryRow(r.Context(), `SELECT jsonb_build_object(
 'bot',$2::boolean,'linked',NOT $3::boolean AND EXISTS(SELECT FROM flow_links WHERE user_id=$1 AND chat_id IS NOT NULL),
 'channel',(SELECT channel_name FROM flow_links WHERE user_id=$1 AND NOT $3::boolean),
 'flows',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.id,'account',account_id,'name',name,'source',source,'privacy',privacy,'zone',zone,'days',days,'slots',slots,'review',review,'paused',paused,'kids',kids,
 'items',COALESCE((SELECT jsonb_agg(row_to_json(q)) FROM (
 SELECT i.id,i.video_id,v.title,i.state,i.detail,i.schedule_id,s.scheduled_at,s.status FROM flow_items i JOIN videos v ON v.id=i.video_id LEFT JOIN schedules s ON s.id=i.schedule_id
 WHERE i.flow_id=f.id ORDER BY i.state='scheduled',CASE WHEN i.state='scheduled' THEN -i.seq ELSE i.seq END LIMIT 100) q),'[]')) ORDER BY f.created_at DESC) FROM posting_flows f WHERE f.user_id=$1),'[]'))`, u.ID, !api && os.Getenv("QUEDULA_TELEGRAM_BOT_TOKEN") != "", api).Scan(&out)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, out)
	return nil
}

func (s *Server) newFlow(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var f flowConfig
	if err := decodeJSON(w, r, &f); err != nil {
		return err
	}
	ctx := r.Context()
	a, err := s.productAccess(ctx, u)
	if err != nil {
		return err
	}
	if !a.Allows(s.browserProductVersion(r)) {
		return httpErr(403, "Sign in again")
	}
	ok, err := s.store.APIAccountAllowed(ctx, u.ID, f.Account, a.AccountLimit)
	if err != nil {
		return err
	}
	if !ok {
		return publishingError(store.ErrAPIAccount)
	}
	acct, err := s.ownedAccount(ctx, f.Account, u)
	if err != nil {
		return err
	}
	if acct.Platform == model.PlatformYouTube {
		if f.Kids == nil || (f.Privacy != "private" && f.Privacy != "public" && f.Privacy != "unlisted") {
			return unprocessable("Select visibility and audience")
		}
	} else if err := checkPrivacy(f.Privacy); err != nil {
		return err
	}
	f.Name = strings.TrimSpace(f.Name)
	if f.Name == "" || len([]rune(f.Name)) > 80 || len(f.Slots) < 1 || len(f.Slots) > 12 || len(f.Days) < 1 || len(f.Days) > 7 {
		return unprocessable("Enter a name, weekdays and 1–12 times")
	}
	if _, err := time.LoadLocation(f.Zone); err != nil || f.Zone == "" || f.Zone == "Local" {
		return unprocessable("Invalid timezone")
	}
	for _, day := range f.Days {
		if day < 0 || day > 6 {
			return unprocessable("Invalid day")
		}
	}
	sort.Strings(f.Slots)
	for i, slot := range f.Slots {
		if _, err := time.Parse("15:04", slot); err != nil || len(slot) != 5 || i > 0 && slot == f.Slots[i-1] {
			return unprocessable("Use distinct times in HH:MM")
		}
	}
	var channel *int64
	switch f.Source {
	case "bot", "channel":
		var linked int64
		if err := s.store.Pool.QueryRow(ctx, "SELECT chat_id,channel_id FROM flow_links WHERE user_id=$1 AND version=$2", u.ID, a.CredentialVersion).Scan(&linked, &channel); err != nil || f.Source == "channel" && channel == nil {
			return unprocessable("Connect Telegram first")
		}
		if f.Source == "bot" {
			channel = nil
		}
	case "manual", "uploads":
	default:
		return unprocessable("Invalid source")
	}
	var id uuid.UUID
	err = s.store.Pool.QueryRow(ctx, `INSERT INTO posting_flows(user_id,account_id,name,source,channel_id,zone,days,slots,privacy,kids,review,version)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, u.ID, f.Account, f.Name, f.Source, channel, f.Zone, f.Days, f.Slots, f.Privacy, derefBool(f.Kids, false), f.Review, a.CredentialVersion).Scan(&id)
	if err != nil {
		return err
	}
	writeJSON(w, 201, map[string]any{"id": id})
	return nil
}

type flowActionBody struct {
	Action string
	ID     uuid.UUID
	Videos []uuid.UUID
}

func (s *Server) enqueue(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var b flowActionBody
	if err := decodeJSON(w, r, &b); err != nil {
		return err
	}
	return s.addVideos(w, r, u, b)
}

func (s *Server) addVideos(w http.ResponseWriter, r *http.Request, u *model.User, b flowActionBody) error {
	if len(b.Videos) == 0 || len(b.Videos) > 100 {
		return unprocessable("Choose 1–100 videos")
	}
	var version uint64
	if req, ok := publicPublishingRequest(r); ok {
		version = req.access.CredentialVersion
	} else {
		version = s.browserProductVersion(r)
	}
	tag, err := s.store.Pool.Exec(r.Context(), `INSERT INTO flow_items(flow_id,video_id,state)
 SELECT f.id,v.id,CASE WHEN f.review THEN 'review' ELSE 'ready' END FROM posting_flows f
 JOIN videos v ON f.user_id=v.user_id JOIN unnest($3::uuid[]) WITH ORDINALITY AS x(id,n) ON v.id=x.id
 WHERE f.id=$1 AND f.user_id=$2 AND f.version=$4 AND NOT f.paused AND v.archived_at IS NULL
 ORDER BY x.n ON CONFLICT DO NOTHING`, b.ID, u.ID, b.Videos, version)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return unprocessable("Already queued, unavailable or paused")
	}
	writeJSON(w, 200, map[string]int64{"added": tag.RowsAffected()})
	return nil
}

func (s *Server) flowAction(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var b flowActionBody
	if err := decodeJSON(w, r, &b); err != nil {
		return err
	}
	var sql string
	switch b.Action {
	case "add":
		return s.addVideos(w, r, u, b)
	case "pause":
		sql = "UPDATE posting_flows SET paused=true WHERE user_id=$1 AND id=$2"
	case "resume":
		sql = `UPDATE posting_flows f SET paused=false WHERE user_id=$1 AND id=$2 AND (source NOT IN ('bot','channel') OR EXISTS(
 SELECT FROM flow_links l WHERE l.user_id=f.user_id AND l.version=f.version AND l.chat_id IS NOT NULL AND (f.source='bot' OR l.channel_id=f.channel_id)))`
	case "delete":
		sql = "DELETE FROM posting_flows WHERE user_id=$1 AND id=$2"
	case "approve":
		sql = `UPDATE flow_items i SET state='ready',due=now(),detail='',lease=NULL FROM posting_flows f WHERE i.flow_id=f.id AND f.user_id=$1 AND i.id=$2 AND i.state IN ('review','error')`
	case "skip":
		sql = `DELETE FROM flow_items i USING posting_flows f WHERE i.flow_id=f.id AND f.user_id=$1 AND i.id=$2 AND i.state<>'scheduled'`
	default:
		return unprocessable("Unknown action")
	}
	tag, err := s.store.Pool.Exec(r.Context(), sql, u.ID, b.ID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpErr(409, "Refresh the queue")
	}
	w.WriteHeader(204)
	return nil
}

func nextSlots(now time.Time, zone string, days []int, slots []string) []time.Time {
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return nil
	}
	local := now.In(loc)
	var times []time.Time
	for i := 0; i <= 31; i++ {
		day := local.AddDate(0, 0, i)
		for _, wd := range days {
			if int(day.Weekday()) != wd {
				continue
			}
			for _, slot := range slots {
				t, err := time.ParseInLocation("2006-01-02 15:04", day.Format("2006-01-02")+" "+slot, loc)
				if err == nil && t.Format("15:04") == slot && t.After(now.Add(2*time.Minute)) {
					times = append(times, t)
				}
			}
			break
		}
	}
	return times
}

func (s *Server) RunFlows(ctx context.Context) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			op, cancel := context.WithTimeout(ctx, 45*time.Second)
			s.processFlow(op)
			cancel()
		}
	}
}

func (s *Server) processFlow(ctx context.Context) {
	var c store.FlowClaim
	var f flowConfig
	var user, video uuid.UUID
	var version uint64
	err := s.store.Pool.QueryRow(ctx, `WITH job AS (
 SELECT i.id FROM flow_items i JOIN posting_flows f ON i.flow_id=f.id WHERE NOT f.paused AND i.state='ready' AND i.due<=now()
 AND NOT EXISTS(SELECT FROM flow_items prev WHERE prev.flow_id=f.id AND prev.state='ready' AND prev.seq<i.seq)
 ORDER BY i.due,i.seq LIMIT 1 FOR UPDATE OF i SKIP LOCKED)
 UPDATE flow_items i SET due=now()+interval '2 minutes',lease=gen_random_uuid()
 FROM job,posting_flows f WHERE i.id=job.id AND i.flow_id=f.id
 RETURNING i.id,i.lease,i.video_id,f.user_id,f.account_id,f.privacy,f.kids,f.zone,f.days,f.slots,f.version`).Scan(&c.ID, &c.Lease, &video, &user, &f.Account, &f.Privacy, &f.Kids, &f.Zone, &f.Days, &f.Slots, &version)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) && ctx.Err() == nil {
			slog.Warn("Flow queue unavailable")
		}
		return
	}
	err = s.planFlow(ctx, c, f, user, video, version)
	if err == nil {
		return
	}
	state, detail := "error", "Check the account and video, then retry"
	var ae *apiError
	switch {
	case errors.Is(err, store.ErrAPIPeriod), errors.Is(err, store.ErrPublishingLimit):
		state, detail = "ready", "Waiting for a free slot or renewed quota"
	case errors.Is(err, store.ErrAPIAccount):
		detail = "Enable this channel in API access"
	case errors.As(err, &ae) && ae.status >= 500:
		state, detail = "ready", "Waiting for access service"
	case errors.As(err, &ae) && ae.status < 500:
		detail = ae.detail
	}
	_, _ = s.store.Pool.Exec(ctx, `UPDATE flow_items SET state=$3,detail=$4,lease=NULL,due=now()+interval '30 minutes' WHERE id=$1 AND lease=$2`, c.ID, c.Lease, state, detail)
}

func (s *Server) planFlow(ctx context.Context, c store.FlowClaim, f flowConfig, user, video uuid.UUID, version uint64) error {
	u, err := s.store.UserByID(ctx, user)
	if err != nil {
		return err
	}
	a, err := s.productAccess(ctx, u)
	if err != nil {
		return err
	}
	if !u.IsActive || !a.Allows(version) {
		return httpErr(403, "Access changed. Create a new flow.")
	}
	acct, err := s.ownedAccount(ctx, f.Account, u)
	if err != nil {
		return err
	}
	v, err := s.ownedVideo(ctx, video, u)
	if err != nil {
		return err
	}
	sc := &model.Schedule{UserID: user, VideoID: video, AccountID: f.Account, Platform: acct.Platform, ViaAPI: true, ProductVersion: version, PrivacyLevel: f.Privacy}
	if acct.Platform == model.PlatformYouTube {
		if err := s.checkYouTubeAccount(acct); err != nil {
			return err
		}
		title := truncateRunes(strings.TrimSpace(v.Title), rules.YouTubeMaxTitleChars)
		sc.YouTubeTitle = &title
		sc.YouTubeDescription = v.Description
		sc.YouTubePrivacy = &f.Privacy
		sc.YouTubeCategoryID = "22"
		sc.YouTubeMadeForKids = derefBool(f.Kids, false)
		sc.PrivacyLevel = "PUBLIC_TO_EVERYONE"
		if err := validateYouTubeSchedule(sc); err != nil {
			return err
		}
	} else {
		caption, err := normalizeCaptionField(v.Title)
		if err != nil {
			return err
		}
		sc.Caption = &caption
		sc.DisableComments = true
		sc.DisableDuet = true
		sc.DisableStitch = true
		constraints, err := s.checkCreatorNow(ctx, acct)
		if err != nil {
			return err
		}
		if err = validatePost(constraints, sc, v); err != nil {
			return err
		}
	}
	c.Slots = nextSlots(time.Now(), f.Zone, f.Days, f.Slots)
	return s.store.ScheduleFlow(ctx, sc, a, c)
}

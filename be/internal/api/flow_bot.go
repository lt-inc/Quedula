package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lt-inc/naebalus/be/internal/media"
	"github.com/lt-inc/naebalus/be/internal/model"
)

type flowBot struct{ token string }

var botHTTP = &http.Client{Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var errBot = errors.New("Telegram unavailable")

// Never propagate HTTP errors: the Telegram token is part of the URL.
func (b flowBot) call(ctx context.Context, method string, params any, result any) error {
	body, _ := json.Marshal(params)
	req, err := http.NewRequestWithContext(ctx, "POST", "https://api.telegram.org/bot"+b.token+"/"+method, bytes.NewReader(body))
	if err != nil {
		return errBot
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := botHTTP.Do(req)
	if err != nil {
		return errBot
	}
	defer res.Body.Close()
	var reply struct {
		OK     bool
		Result json.RawMessage
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 2<<20)).Decode(&reply) != nil || !reply.OK {
		return errBot
	}
	if result != nil && json.Unmarshal(reply.Result, result) != nil {
		return errBot
	}
	return nil
}

func (s *Server) botLink(w http.ResponseWriter, r *http.Request, u *model.User) error {
	var body struct{ Disconnect bool }
	if err := decodeJSON(w, r, &body); err != nil {
		return err
	}
	ctx := r.Context()
	if body.Disconnect {
		_, err := s.store.Pool.Exec(ctx, `WITH gone AS (DELETE FROM flow_links WHERE user_id=$1 RETURNING user_id)
 UPDATE posting_flows SET paused=true WHERE user_id=$1 AND source IN ('channel','bot')`, u.ID)
		if err != nil {
			return err
		}
		w.WriteHeader(204)
		return nil
	}
	b := flowBot{os.Getenv("QUEDULA_TELEGRAM_BOT_TOKEN")}
	var me struct{ Username string }
	if b.token == "" || b.call(ctx, "getMe", map[string]any{}, &me) != nil {
		return httpErr(503, "Telegram not configured")
	}
	raw := make([]byte, 24)
	rand.Read(raw)
	code := hex.EncodeToString(raw)
	tag, err := s.store.Pool.Exec(ctx, `INSERT INTO flow_links(user_id,version,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')
 ON CONFLICT(user_id) DO UPDATE SET token_hash=$3,version=$2,expires_at=excluded.expires_at WHERE flow_links.chat_id IS NULL`, u.ID, s.browserProductVersion(r), keyHash(code))
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return httpErr(409, "Disconnect Telegram first")
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, map[string]string{"url": "https://t.me/" + me.Username + "?start=" + code})
	return nil
}

type botMessage struct {
	ID   int64 `json:"message_id"`
	Chat struct {
		ID   int64
		Type string
	}
	Text, Caption string
	Protected     bool `json:"has_protected_content"`
	Video         *struct {
		File string `json:"file_id"`
		Size int64  `json:"file_size"`
	}
}
type botUpdate struct {
	ID      int64 `json:"update_id"`
	Message *botMessage
	Post    *botMessage `json:"channel_post"`
}

func (s *Server) RunBot(ctx context.Context) {
	b := flowBot{os.Getenv("QUEDULA_TELEGRAM_BOT_TOKEN")}
	if b.token == "" {
		return
	}
	for ctx.Err() == nil {
		if s.pollBot(ctx, b) != nil && ctx.Err() == nil {
			slog.Warn("Telegram polling unavailable")
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(15 * time.Second):
		}
	}
}

func (s *Server) pollBot(ctx context.Context, b flowBot) error {
	conn, err := s.store.Pool.Acquire(ctx)
	if err != nil {
		return err
	}
	var leader bool
	if err = conn.QueryRow(ctx, "SELECT pg_try_advisory_lock(730290113)").Scan(&leader); err != nil {
		conn.Hijack().Close(context.Background())
		return err
	}
	if !leader {
		conn.Release()
		return err
	}
	// Closing this dedicated session releases the advisory lock even during shutdown.
	defer func() { conn.Hijack().Close(context.Background()) }()
	var offset int64
	if err = conn.QueryRow(ctx, "SELECT next_id FROM flow_bot_cursor").Scan(&offset); err != nil {
		return err
	}
	for ctx.Err() == nil {
		var batch []botUpdate
		if err = b.call(ctx, "getUpdates", map[string]any{"offset": offset, "limit": 10, "timeout": 25, "allowed_updates": []string{"message", "channel_post"}}, &batch); err != nil {
			return err
		}
		for _, up := range batch {
			op, cancel := context.WithTimeout(ctx, 90*time.Second)
			s.botUpdate(op, b, up)
			cancel()
			offset = up.ID + 1
			if _, err = conn.Exec(ctx, "UPDATE flow_bot_cursor SET next_id=$1", offset); err != nil {
				return err
			}
		}
	}
	return nil
}

func (b flowBot) send(ctx context.Context, chat int64, text string) {
	_ = b.call(ctx, "sendMessage", map[string]any{"chat_id": chat, "text": text}, nil)
}

func (b flowBot) owner(ctx context.Context, id, chat int64) bool {
	var member struct{ Status string }
	return b.call(ctx, "getChatMember", map[string]any{"chat_id": id, "user_id": chat}, &member) == nil && member.Status == "creator"
}

func (s *Server) botUpdate(ctx context.Context, b flowBot, up botUpdate) {
	msg := up.Message
	channel := up.Post != nil
	if channel {
		msg = up.Post
	}
	if msg == nil || (!channel && msg.Chat.Type != "private") || channel && msg.Video == nil {
		return
	}
	chat := msg.Chat.ID
	cmd, arg, _ := strings.Cut(strings.TrimSpace(msg.Text), " ")
	if !channel && cmd == "/start" && len(arg) == 48 {
		tag, err := s.store.Pool.Exec(ctx, `UPDATE flow_links SET chat_id=$1,token_hash=NULL,expires_at=NULL WHERE token_hash=$2 AND expires_at>now() AND chat_id IS NULL`, chat, keyHash(arg))
		if err != nil || tag.RowsAffected() != 1 {
			b.send(ctx, chat, "Ссылка устарела или Telegram уже привязан. Получите новую ссылку в Quedula.")
			return
		}
	}
	var user uuid.UUID
	var version uint64
	var sourceID *int64
	source := "bot"
	query := "SELECT user_id,version,chat_id FROM flow_links WHERE chat_id=$1"
	if channel {
		source = "channel"
		id := chat
		sourceID = &id
		query = "SELECT user_id,version,chat_id FROM flow_links WHERE channel_id=$1"
	}
	if err := s.store.Pool.QueryRow(ctx, query, msg.Chat.ID).Scan(&user, &version, &chat); err != nil {
		if !channel {
			b.send(ctx, chat, "Откройте https://www.quedula.me/flows и подключите Telegram.")
		}
		return
	}
	u, err := s.store.UserByID(ctx, user)
	if err != nil || !u.IsActive {
		return
	}
	a, err := s.productAccess(ctx, u)
	if err != nil || !a.Allows(version) {
		b.send(ctx, chat, "Проверьте доступ и заново подключите Telegram в Quedula.")
		return
	}
	if msg.Video != nil {
		if channel && !b.owner(ctx, msg.Chat.ID, chat) {
			b.send(ctx, chat, "Не удалось подтвердить владельца канала. Импорт пропущен.")
			return
		}
		if msg.Protected || msg.Video.Size > 20<<20 {
			b.send(ctx, chat, "Защищённое видео или файл больше 20 МБ. Используйте сайт для собственных больших файлов.")
			return
		}
		var active bool
		if s.store.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT FROM posting_flows WHERE user_id=$1 AND source=$2 AND channel_id IS NOT DISTINCT FROM $3::bigint AND NOT paused AND version=$4)`, user, source, sourceID, version).Scan(&active) != nil || !active {
			if !channel {
				b.send(ctx, chat, "Создайте активный поток с источником «Бот».")
			}
			return
		}
		if err := s.importBotVideo(ctx, b, msg, user, a.Free, source, sourceID); err != nil {
			b.send(ctx, chat, "Не удалось импортировать. Проверьте размер, формат MP4 и свободное место. Повторите отправку.")
			return
		}
		b.send(ctx, chat, "Видео добавлено. Проверить очередь /queue")
		return
	}
	switch cmd {
	case "/channel":
		var info struct {
			ID             int64
			Type, Username string
		}
		if !strings.HasPrefix(arg, "@") || b.call(ctx, "getChat", map[string]any{"chat_id": arg}, &info) != nil || info.Type != "channel" || !b.owner(ctx, info.ID, chat) {
			b.send(ctx, chat, "Добавьте бота администратором своего канала и отправьте /channel @username. Подключить канал может только владелец.")
			return
		}
		tag, err := s.store.Pool.Exec(ctx, "UPDATE flow_links SET channel_id=$2,channel_name=$3 WHERE user_id=$1 AND chat_id=$4 AND (channel_id IS NULL OR channel_id=$2)", user, info.ID, info.Username, chat)
		if err != nil || tag.RowsAffected() == 0 {
			b.send(ctx, chat, "Канал уже занят или нужно сначала отключить предыдущую привязку.")
			return
		}
		b.send(ctx, chat, "Канал подключён. Создайте поток на https://www.quedula.me/flows")
	case "/queue":
		rows, err := s.store.Pool.Query(ctx, `SELECT f.name,v.title,i.state,i.id FROM flow_items i JOIN posting_flows f ON f.id=i.flow_id JOIN videos v ON v.id=i.video_id WHERE f.user_id=$1 AND f.version=$2 AND i.state<>'scheduled' ORDER BY i.seq LIMIT 8`, user, version)
		if err != nil {
			return
		}
		var lines []string
		for rows.Next() {
			var name, title, state, id string
			if rows.Scan(&name, &title, &state, &id) != nil {
				break
			}
			line := fmt.Sprintf("%s · %s · %s", name, truncateRunes(title, 60), state)
			if state == "review" {
				line += "\n/approve " + id + "\n/skip " + id
			}
			lines = append(lines, line)
		}
		rows.Close()
		b.send(ctx, chat, strings.Join(lines, "\n")+"\nОчередь и календарь → https://www.quedula.me/flows")
	case "/approve", "/skip":
		id, err := uuid.Parse(arg)
		if err != nil {
			b.send(ctx, chat, "Выберите запись из /queue")
			return
		}
		q := `UPDATE flow_items i SET state='ready',due=now() FROM posting_flows f WHERE `
		if cmd == "/skip" {
			q = "DELETE FROM flow_items i USING posting_flows f WHERE "
		}
		tag, err := s.store.Pool.Exec(ctx, q+"i.flow_id=f.id AND f.user_id=$1 AND i.id=$2 AND f.version=$3 AND i.state='review'", user, id, version)
		if err != nil || tag.RowsAffected() == 0 {
			b.send(ctx, chat, "Запись недоступна.")
			return
		}
		b.send(ctx, chat, "Готово. /queue")
	default:
		b.send(ctx, chat, "Quedula · Отправьте своё MP4-видео до 20 МБ с подписью для потоков «Бот».\n/channel @username — подключить свой канал\n/queue — очередь и одобрение\nhttps://www.quedula.me/flows")
	}
}

func (s *Server) importBotVideo(ctx context.Context, b flowBot, msg *botMessage, user uuid.UUID, free bool, source string, channel *int64) error {
	id := uuid.NewSHA1(user, []byte(fmt.Sprintf("telegram:%d:%d", msg.Chat.ID, msg.ID)))
	if _, err := s.store.ScheduleVideo(ctx, id); err == nil {
		return nil
	}
	var file struct {
		Path string `json:"file_path"`
	}
	if b.call(ctx, "getFile", map[string]any{"file_id": msg.Video.File}, &file) != nil || !strings.HasSuffix(strings.ToLower(file.Path), ".mp4") {
		return errBot
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.telegram.org/file/bot"+b.token+"/"+file.Path, nil)
	if err != nil {
		return errBot
	}
	res, err := botHTTP.Do(req)
	if err != nil {
		return errBot
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errBot
	}
	tmp, err := os.CreateTemp("", "quedula-*.mp4")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	n, err := io.Copy(tmp, io.LimitReader(res.Body, (20<<20)+1))
	closeErr := tmp.Close()
	if err != nil || closeErr != nil || n == 0 || n > 20<<20 {
		return errBot
	}
	sec, err := media.ProbeDuration(ctx, tmp.Name())
	if err != nil || sec <= 0 {
		return errBot
	}
	title := truncateRunes(strings.TrimSpace(msg.Caption), maxTitleLen)
	if title == "" {
		title = fmt.Sprintf("Telegram %d", msg.ID)
	}
	key := fmt.Sprintf("videos/%s/%s/video.mp4", user, uuid.New())
	if _, err = s.storage.UploadFile(ctx, key, tmp.Name(), "video/mp4"); err != nil {
		return err
	}
	v := &model.Video{ID: id, UserID: user, Title: title, Filename: "video.mp4", MinioObjectKey: key, FileSize: n, FlowSource: source, FlowChannel: channel}
	insert := s.store.InsertVideo
	if free {
		insert = s.store.InsertFreeAPIVideo
	}
	if err = insert(ctx, v); err != nil {
		_ = s.storage.Delete(context.WithoutCancel(ctx), key)
		return err
	}
	return s.store.SetDurationIfNull(ctx, v.ID, sec)
}

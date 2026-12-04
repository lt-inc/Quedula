package youtube

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
)

type VideoStatus struct {
	Upload    string `json:"uploadStatus"`
	Privacy   string `json:"privacyStatus"`
	Failure   string `json:"failureReason"`
	Rejection string `json:"rejectionReason"`
}

// LookupVideoStatus returns nil while the authorized channel cannot see the uploaded video.
func (c *Client) LookupVideoStatus(ctx context.Context, token, videoID string) (*VideoStatus, error) {
	params := url.Values{"id": {videoID}, "part": {"status"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://www.googleapis.com/youtube/v3/videos?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	code, body, _, err := doRead(c.http, req)
	if err != nil {
		return nil, err
	}
	if code < 200 || code > 299 {
		return nil, parseAPIError(code, body)
	}
	var response struct {
		Items []struct {
			ID     string      `json:"id"`
			Status VideoStatus `json:"status"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &response); err != nil {
		return nil, err
	}
	for _, item := range response.Items {
		if item.ID == videoID {
			return &item.Status, nil
		}
	}
	return nil, nil
}

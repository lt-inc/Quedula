package api

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
)

var rangeRe = regexp.MustCompile(`^bytes=(\d*)-(\d*)$`)

var errBadRange = errors.New("unsatisfiable or unsupported range")

// parseRange parses a single-range `Range` header into inclusive (start, end).
// ok=false means "no range requested" (serve the whole file). An error means the
// range is unsatisfiable or unsupported (answer 416).
func parseRange(header string, size int64) (start, end int64, ok bool, err error) {
	if header == "" {
		return 0, 0, false, nil
	}
	m := rangeRe.FindStringSubmatch(strings.TrimSpace(header))
	if m == nil || (m[1] == "" && m[2] == "") {
		return 0, 0, false, errBadRange
	}
	if m[1] != "" {
		if start, err = strconv.ParseInt(m[1], 10, 64); err != nil {
			return 0, 0, false, errBadRange
		}
		if m[2] != "" {
			if end, err = strconv.ParseInt(m[2], 10, 64); err != nil {
				return 0, 0, false, errBadRange
			}
		} else {
			end = size - 1
		}
	} else { // suffix range: last N bytes
		suffix, perr := strconv.ParseInt(m[2], 10, 64)
		if perr != nil || suffix == 0 {
			return 0, 0, false, errBadRange
		}
		start = max(size-suffix, 0)
		end = size - 1
	}
	end = min(end, size-1)
	if start > end || start >= size {
		return 0, 0, false, errBadRange
	}
	return start, end, true, nil
}

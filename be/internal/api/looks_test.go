package api

import (
	"testing"
	"time"

	"github.com/lt-inc/naebalus/be/internal/model"
)

func TestToLookOut(t *testing.T) {
	l := &model.EditLook{
		Name: "Sunset", Description: "warm", CreatedAt: time.Unix(0, 0),
		Look: []byte(`{"color":{"contrast":1.2,"lut":"golden_hour","lut_strength":1},"custom":{"vf":"eq=contrast=1.1","description":"punchy"}}`),
	}
	o := toLookOut(l)
	if o.Color == nil || o.Color.LUT != "golden_hour" || o.Color.Saturation != 1 {
		t.Fatalf("color not decoded with defaults: %+v", o.Color)
	}
	if o.Custom == nil || o.Custom.VF != "eq=contrast=1.1" {
		t.Fatalf("custom: %+v", o.Custom)
	}
	// a broken stored body must not crash the list
	if o := toLookOut(&model.EditLook{Name: "x", Look: []byte(`not json`)}); o.Color != nil || o.Custom != nil {
		t.Fatalf("broken body: %+v", o)
	}
}

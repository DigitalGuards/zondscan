package utils

import "testing"

func TestHexToIntHandlesShortBareHexAndEmpty(t *testing.T) {
	cases := []struct {
		in   string
		want int64
	}{
		{"", 0},
		{"0x", 0},
		{"0x0", 0},
		{"a", 10},
		{"ff", 255},
		{"0xff", 255},
		{"0X10", 16},
		{"not-hex", 0},
	}
	for _, tc := range cases {
		if got := HexToInt(tc.in).Int64(); got != tc.want {
			t.Errorf("HexToInt(%q) = %d, want %d", tc.in, got, tc.want)
		}
	}
}

func TestSubtractHexNumbersClampsUnderflowToZero(t *testing.T) {
	if got := SubtractHexNumbers("0x10", "0x20"); got != "0x0" {
		t.Fatalf("SubtractHexNumbers underflow = %q, want 0x0", got)
	}
	if got := SubtractHexNumbers("0x25", "0x10"); got != "0x15" {
		t.Fatalf("SubtractHexNumbers(0x25, 0x10) = %q, want 0x15", got)
	}
}

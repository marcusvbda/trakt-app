package deadlines_test

import (
	"testing"

	"go.laravel.com/date"

	"app/deadlines"
)

func day(t *testing.T, text string) date.Date {
	t.Helper()

	parsed, err := date.Parse(text)
	if err != nil {
		t.Fatal(err)
	}

	return parsed
}

func TestWorkday(t *testing.T) {
	for text, want := range map[string]bool{
		"2027-02-05": true,  // Friday before carnival
		"2027-02-06": false, // Saturday
		"2027-02-07": false, // Sunday
		"2027-02-08": false, // carnival Monday
		"2027-02-09": false, // carnival Tuesday
		"2027-02-10": true,  // Ash Wednesday
		"2026-02-16": false, // carnival of another year
		"2026-02-17": false,
		"2028-02-28": false,
		"2028-02-29": false, // carnival on a leap day
		"2027-03-26": false, // Good Friday
		"2027-03-29": true,  // Monday after Easter
		"2027-05-27": true,  // Corpus Christi is not a national holiday
		"2027-01-01": false,
		"2027-04-21": false,
		"2026-05-01": false,
		"2027-09-07": false,
		"2027-10-12": false,
		"2027-11-02": false,
		"2027-11-15": false,
		"2026-11-20": false,
		"2026-12-25": false,
		"2026-12-24": true,
	} {
		if got := deadlines.Workday(day(t, text)); got != want {
			t.Errorf("Workday(%s) = %t", text, got)
		}
	}
}

func TestWorkdays(t *testing.T) {
	for _, test := range []struct {
		from, to string
		want     int
	}{
		{"2027-01-04", "2027-02-26", 38},
		{"2027-01-04", "2027-02-05", 25},
		{"2027-02-03", "2027-02-24", 14},
		{"2027-02-06", "2027-02-09", 0},
		{"2027-02-05", "2027-02-05", 1},
		{"2027-02-05", "2027-02-04", 0},
	} {
		if got := deadlines.Workdays(day(t, test.from), day(t, test.to)); got != test.want {
			t.Errorf("Workdays(%s, %s) = %d, want %d", test.from, test.to, got, test.want)
		}
	}
}

func TestAHolidayHasAName(t *testing.T) {
	for text, want := range map[string]deadlines.Holiday{
		"2027-02-08": "carnival", "2027-02-09": "carnival", "2027-02-10": "", "2027-03-26": "good_friday",
		"2027-09-07": "independence", "2027-09-08": "", "2027-12-25": "christmas",
	} {
		if got := deadlines.HolidayOn(day(t, text)); got != want {
			t.Errorf("HolidayOn(%s) = %q, want %q", text, got, want)
		}
	}
}

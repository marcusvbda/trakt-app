package aiusage

import (
	"slices"
	"testing"
	"time"
)

func TestHowCloseAMonthIsToItsCap(t *testing.T) {
	const dollar = 1_000_000
	for name, test := range map[string]struct {
		spent, cap int64
		state      State
		percent    int64
	}{
		"nothing used":          {0, 20 * dollar, Within, 0},
		"just below the notice": {16*dollar - 1, 20 * dollar, Within, 79},
		"at the notice":         {16 * dollar, 20 * dollar, Near, 80},
		"just below the cap":    {20*dollar - 1, 20 * dollar, Near, 99},
		"at the cap":            {20 * dollar, 20 * dollar, Reached, 100},
		"past the cap":          {23 * dollar, 20 * dollar, Reached, 100},
		"no cap":                {500 * dollar, 0, Uncapped, 0},
	} {
		t.Run(name, func(t *testing.T) {
			month := Month{Spent: test.spent, Cap: test.cap}
			if month.State() != test.state || month.Percent() != test.percent {
				t.Errorf("state %s, percent %d", month.State(), month.Percent())
			}
		})
	}
}

func TestAMonthRenewsOnTheFirstOfTheNext(t *testing.T) {
	december := Month{Start: time.Date(2026, time.December, 1, 0, 0, 0, 0, time.UTC)}
	if got := december.Renews().Format(time.DateOnly); got != "2027-01-01" {
		t.Errorf("renews on %s", got)
	}
}

func TestThePartsOfAMonthAddUpToItsPercent(t *testing.T) {
	for name, test := range map[string]struct {
		cap         int64
		parts, want []int64
	}{
		"nothing used":                  {100, []int64{0, 0}, []int64{0, 0}},
		"no cap":                        {0, []int64{5, 5}, []int64{0, 0}},
		"whole numbers":                 {100, []int64{23, 14, 5}, []int64{23, 14, 5}},
		"the rest to who lost the most": {1_000, []int64{106, 207, 107}, []int64{10, 21, 11}},
		"past the cap":                  {100, []int64{100, 100, 100}, []int64{34, 33, 33}},
	} {
		t.Run(name, func(t *testing.T) {
			month := Month{Cap: test.cap}
			var total int64
			for _, part := range test.parts {
				month.Spent += part
			}
			got := month.Split(test.parts)
			for _, share := range got {
				total += share
			}
			if !slices.Equal(got, test.want) || total != month.Percent() {
				t.Errorf("split = %v of %d%%", got, month.Percent())
			}
		})
	}
}

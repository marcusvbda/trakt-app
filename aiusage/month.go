package aiusage

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"time"

	"go.laravel.com/date"
	"go.laravel.com/db"
)

// State is how close a workspace is to what its month allows.
type State string

const (
	// Uncapped is a workspace that may use any amount.
	Uncapped State = "uncapped"
	Within   State = "within"
	// Near is a workspace that used [NearPercent] of its cap, or more.
	Near State = "near"
	// Reached is a workspace whose calls are refused until the month ends.
	Reached State = "reached"
)

// NearPercent is the share of the cap from which a workspace is warned.
const NearPercent = 80

// Month is what a workspace used in the current month, in UTC, which is the one
// its cap counts. Costs are in millionths of a dollar.
type Month struct {
	Start time.Time
	Spent int64
	// Cap is 0 when there is none.
	Cap int64
	// Works is Spent by the work it was for.
	Works map[string]int64
}

// Month returns what the workspace used. The cap and the screen read this alone,
// so they cannot disagree.
func (l *Ledger) Month(ctx context.Context, workspaceID int64) (Month, error) {
	now := date.Now(ctx).UTC()
	month := Month{
		Start: time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC), Cap: l.cap, Works: map[string]int64{},
	}
	works, err := db.Select[struct {
		Work  string
		Spent int64
	}](ctx, `select work, sum(cost_micros)::bigint as spent from ai_usage
		where workspace_id = ? and created_at >= ? and cost_micros is not null group by work`, workspaceID, month.Start)
	if err != nil {
		return Month{}, fmt.Errorf("sum the workspace's ai cost: %w", err)
	}
	for _, work := range works {
		month.Works[work.Work] = work.Spent
		month.Spent += work.Spent
	}

	return month, nil
}

// State says how close the month is to its cap.
func (m Month) State() State {
	switch {
	case m.Cap == 0:
		return Uncapped
	case m.Spent >= m.Cap:
		return Reached
	case m.Spent*100 >= m.Cap*NearPercent:
		return Near
	default:
		return Within
	}
}

// Percent is the share of the cap that is used, rounded down and at most 100, so
// that it agrees with [Month.State]. It is 0 without a cap.
func (m Month) Percent() int64 {
	if m.Cap == 0 {
		return 0
	}

	return min(100, m.Spent*100/m.Cap)
}

// Split divides [Month.Percent] among parts of what was spent, in whole numbers
// that add up to it. What rounding down leaves goes to the parts that lost the
// most.
func (m Month) Split(parts []int64) []int64 {
	shares, lost := make([]int64, len(parts)), make([]int64, len(parts))
	if m.Spent == 0 {
		return shares
	}
	left := m.Percent()
	order := make([]int, len(parts))
	for i, part := range parts {
		shares[i], lost[i] = m.Percent()*part/m.Spent, m.Percent()*part%m.Spent
		left -= shares[i]
		order[i] = i
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(lost[b], lost[a]) })
	for _, i := range order[:min(int(left), len(order))] {
		shares[i]++
	}

	return shares
}

// Renews is the day the next month begins.
func (m Month) Renews() time.Time { return m.Start.AddDate(0, 1, 0) }

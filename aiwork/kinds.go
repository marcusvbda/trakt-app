package aiwork

// Kind is what a kind of work is to the people who asked for it.
type Kind string

const (
	Meetings   Kind = "meetings"
	Plans      Kind = "plans"
	Dictations Kind = "dictations"
	// Others is work that is recorded under a name no longer in use.
	Others Kind = "others"
)

// Kinds are the ones that people know of, in the order they are shown.
var Kinds = []Kind{Meetings, Plans, Dictations}

var kinds = map[Work]Kind{Understand: Meetings, Meeting: Meetings, Plan: Plans, Dictation: Dictations}

// KindOf returns the kind of a recorded work.
func KindOf(work string) Kind {
	if kind, known := kinds[Work(work)]; known {
		return kind
	}

	return Others
}

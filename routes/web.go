// Package routes declares the application's HTTP routes and channels.
package routes

import (
	"net/http"

	"go.laravel.com/auth"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
	"go.laravel.com/rate"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	dictating "app/dictation"
	"app/handlers/auth/continuation"
	"app/handlers/auth/notice"
	"app/handlers/auth/notification"
	"app/handlers/auth/password"
	"app/handlers/auth/passwordlink"
	"app/handlers/auth/passwordlinksent"
	"app/handlers/auth/passwordupdated"
	"app/handlers/auth/registration"
	"app/handlers/auth/session"
	"app/handlers/auth/verification"
	"app/handlers/avatar"
	"app/handlers/currentworkspace"
	"app/handlers/dictation"
	"app/handlers/home"
	"app/handlers/invitation"
	"app/handlers/invitationacceptance"
	"app/handlers/maestrodrawing"
	"app/handlers/maestromessage"
	"app/handlers/meetings/answer"
	"app/handlers/meetings/approval"
	"app/handlers/meetings/attempt"
	"app/handlers/meetings/meeting"
	"app/handlers/meetings/plan"
	"app/handlers/meetings/planattempt"
	"app/handlers/meetings/planduration"
	"app/handlers/meetings/rejection"
	"app/handlers/meetings/revision"
	"app/handlers/meetings/revisionattempt"
	"app/handlers/meetings/stage"
	"app/handlers/onboarding"
	"app/handlers/onboardingready"
	"app/handlers/projects"
	"app/handlers/settings/account"
	"app/handlers/settings/autonomy"
	settingsindex "app/handlers/settings/index"
	teaminvitation "app/handlers/settings/invitation"
	"app/handlers/settings/kanban"
	"app/handlers/settings/maestro"
	"app/handlers/settings/member"
	"app/handlers/settings/operation"
	settingspassword "app/handlers/settings/password"
	"app/handlers/settings/summary"
	"app/handlers/settings/team"
	"app/handlers/settings/usage"
	"app/handlers/settings/visibility"
	"app/handlers/settings/workspace"
	"app/handlers/workspacelogo"
	"app/models"
	"app/workspaces"
)

// Web declares the session and CSRF protected routes.
//
// The throttles here count by network, or by user once signed in. Limits per
// email address are applied by the handlers.
func Web(route *routing.Router, _ *config.Config) {
	route.Middleware(auth.Authenticate{}, auth.RequireVerifiedEmail{}).Group(func(route *routing.Router) {
		route.Get("/continue", continuation.Show).Name("auth.continue")
		// One's own needs no workspace. Anyone else's is checked against it.
		route.Get("/avatars/{user}", avatar.Show).Name("avatars.show")
		// The switcher shows every workspace one belongs to, not only the one in use.
		route.Get("/workspaces/{workspace}/logo", workspacelogo.Show).Name("workspaces.logo")

		// Everything operational goes in here: it needs a workspace.
		route.Middleware(workspaces.Require{}, web.MiddlewareFunc(usage.Share)).Group(func(route *routing.Router) {
			route.Get("/", home.Show).Name(workspaces.HomeRoute)
			route.Get("/projects", projects.Index).Name("projects")
			route.Get("/projects/{project}", projects.Show).Name("projects.show")
			route.Get("/maestro/drawing", maestrodrawing.Show).Name("maestro.drawing")
			route.Post("/dictations", dictation.Store).Name("dictations.store").
				Middleware(middleware.ThrottlePerMinute(20).WithBucket("dictation")).
				// A recording, and what the form around it takes.
				Limits(web.Limits{Body: dictating.MaxBytes + 64<<10})

			route.Middleware(workspaces.RequireRole{Roles: models.ManagerRoles}).Group(planning)
			settings(route)
		})
		route.Middleware(workspaces.BelowOwnedLimit{}).Group(func(route *routing.Router) {
			route.Get("/onboarding", onboarding.Show).Name(workspaces.OnboardingRoute)
		})
		// Not behind BelowOwnedLimit: a repeated request finds the workspace its
		// first one made, and succeeds.
		route.Post("/onboarding", onboarding.Store).Name("onboarding.store").
			Middleware(middleware.ThrottlePerMinute(10).WithBucket("onboarding")).
			// The maestro's own drawing travels in it.
			Limits(web.Limits{Body: 4 << 20})

		route.Put("/current-workspace", currentworkspace.Update).Name("workspaces.switch")
	})

	// Open to anyone with the link, signed in or not.
	route.Get("/invitations/{token}", invitation.Show).Name("invitations.show").
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("invitation-open"))
	route.Post("/invitation-acceptances", invitationacceptance.Store).Name("invitations.accept").
		Middleware(middleware.ThrottlePerMinute(10).WithBucket("invitation-accept"))

	route.Middleware(auth.Authenticate{}).Group(func(route *routing.Router) {
		route.Post("/logout", session.Destroy).Name("logout")
	})

	route.Middleware(auth.RedirectIfAuthenticated{}).Group(func(route *routing.Router) {
		route.Get("/login", session.Create).Name("login")
		route.Post("/login", session.Store).Name("login.store").
			Middleware(middleware.ThrottlePerMinute(20).WithBucket("login"))

		route.Get("/register", registration.Create).Name("register")
		route.Post("/register", registration.Store).Name("register.store").
			Middleware(middleware.ThrottlePerMinute(5).WithBucket("signup").WithLimits(rate.PerDay(30)))

		route.Get("/forgot-password", passwordlink.Create).Name("password.request")
		route.Post("/forgot-password", passwordlink.Store).Name("password.email").
			Middleware(middleware.ThrottlePerHour(10).WithBucket("password-email"))
		route.Get("/forgot-password/sent", passwordlinksent.Show).Name("password.sent")

		route.Get("/reset-password/{token}", password.Edit).Name("password.reset")
		route.Post("/reset-password", password.Update).Name("password.update").
			Middleware(middleware.ThrottlePerMinute(10).WithBucket("password-reset"))
		route.Get("/password-updated", passwordupdated.Show).Name("password.updated")
	})

	// Open to anyone: a signed-in, unconfirmed user must not loop between the
	// notice and home.
	route.Get("/email/verify", notice.Show).Name("verification.notice")
	route.Post("/email/verification-notification", notification.Store).Name("verification.send").
		Middleware(middleware.ThrottlePerHour(10).WithBucket("verification-send"))
	route.Get("/email/verify/{token}", verification.Show).Name("verification.show").
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("verification-open"))
	route.Post("/email/verify", verification.Store).Name("verification.confirm").
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("verification-confirm"))

	route.Fallback(func(*web.Request) *web.Response {
		return web.Abort(http.StatusNotFound)
	})
}

// planning declares the meeting in which a goal becomes a plan. Each one is only
// for who started it.
func planning(route *routing.Router) {
	route.Post("/maestro/messages", maestromessage.Store).Name("maestro.messages.store").
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("maestro-message"))
	route.Post("/meetings", meeting.Store).Name("meetings.store").
		Middleware(middleware.ThrottlePerMinute(10).WithBucket("meeting"))
	route.Get("/meetings/{meeting}", meeting.Show).Name("meetings.show")

	// Each of these may make the maestro think.
	route.Middleware(middleware.ThrottlePerMinute(60).WithBucket("meeting-answer")).Group(func(route *routing.Router) {
		route.Post("/meetings/{meeting}/turns/{turn}/answer", answer.Store).Name("meetings.answer")
		route.Post("/meetings/{meeting}/attempts", attempt.Store).Name("meetings.attempt")
		route.Put("/meetings/{meeting}/stages/{stage}", stage.Update).Name("meetings.stages.update")
		route.Post("/meetings/{meeting}/revisions", revision.Store).Name("meetings.revisions.store")
		route.Put("/meetings/{meeting}/revisions/{revision}", revision.Update).Name("meetings.revisions.update")
		route.Delete("/meetings/{meeting}/revisions", revision.Destroy).Name("meetings.revisions.destroy")
		route.Post("/meetings/{meeting}/revisions/{revision}/attempts", revisionattempt.Store).
			Name("meetings.revisions.attempt")
		route.Post("/meetings/{meeting}/plans", plan.Store).Name("meetings.plans.store")
		route.Put("/meetings/{meeting}/plans/{plan}", plan.Update).Name("meetings.plans.update")
		route.Delete("/meetings/{meeting}/plans", plan.Destroy).Name("meetings.plans.destroy")
		route.Post("/meetings/{meeting}/plan-attempts", planattempt.Store).Name("meetings.plans.attempt")
		route.Put("/meetings/{meeting}/plans/{plan}/durations", planduration.Update).Name("meetings.plans.durations.update")
		route.Post("/meetings/{meeting}/approval", approval.Store).Name("meetings.approval")
		route.Post("/meetings/{meeting}/rejection", rejection.Store).Name("meetings.rejection")
	})
}

// settings declares the screens that change what the onboarding chose, and more.
func settings(route *routing.Router) {
	route.Middleware(web.MiddlewareFunc(summary.Share)).Group(settingsScreens)
}

func settingsScreens(route *routing.Router) {
	route.Get("/settings", settingsindex.Show).Name("settings")
	route.Get("/settings/account", account.Edit).Name("settings.account")
	route.Put("/settings/account", account.Update).Name("settings.account.update").
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("profile")).
		// The photo travels in it, already cut small.
		Limits(web.Limits{Body: 256 << 10})
	route.Put("/settings/account/password", settingspassword.Update).Name("settings.password.update").
		Middleware(middleware.ThrottlePerMinute(6).WithBucket("password-change"))

	route.Put("/settings/operation", operation.Update).Name("settings.operation.update").
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("operation"))

	route.Middleware(workspaces.RequireRole{Roles: []models.Role{models.RoleOwner}}).
		Get("/onboarding/ready", onboardingready.Show).Name("onboarding.ready")
	route.Middleware(workspaces.RequireRole{Roles: models.ManagerRoles}).Group(func(route *routing.Router) {
		route.Get("/settings/workspace", workspace.Edit).Name("settings.workspace")
		route.Put("/settings/workspace", workspace.Update).Name("settings.workspace.update").
			Middleware(middleware.ThrottlePerMinute(20).WithBucket("workspace")).
			// The logo travels in it, already cut small.
			Limits(web.Limits{Body: 256 << 10})
		route.Get("/settings/maestro", maestro.Edit).Name("settings.maestro")
		route.Put("/settings/maestro", maestro.Update).Name("settings.maestro.update").
			Middleware(middleware.ThrottlePerMinute(10).WithBucket("maestro")).
			// The maestro's own drawing travels in it.
			Limits(web.Limits{Body: 4 << 20})
		route.Get("/settings/autonomy", autonomy.Edit).Name("settings.autonomy")
		route.Put("/settings/autonomy", autonomy.Update).Name("settings.autonomy.update").
			Middleware(middleware.ThrottlePerMinute(20).WithBucket("autonomy"))

		route.Get("/settings/kanban", kanban.Edit).Name("settings.kanban")
		route.Put("/settings/kanban", kanban.Update).Name("settings.kanban.update").
			Middleware(middleware.ThrottlePerMinute(20).WithBucket("kanban"))

		route.Get("/settings/usage", usage.Show).Name("settings.usage")

		route.Get("/settings/team", team.Show).Name("settings.team")
		route.Put("/settings/team/visibility", visibility.Update).Name("settings.visibility.update").
			Middleware(middleware.ThrottlePerMinute(20).WithBucket("visibility"))
		route.Post("/settings/team/invitations", teaminvitation.Store).Name("settings.invitations.store").
			Middleware(middleware.ThrottlePerMinute(20).WithBucket("invite"))
		// One limit for all of these: whoever tidies the team up goes through several people.
		route.Middleware(middleware.ThrottlePerMinute(60).WithBucket("team")).Group(func(route *routing.Router) {
			route.Put("/settings/team/invitations/{invitation}", teaminvitation.Update).Name("settings.invitations.update")
			route.Delete("/settings/team/invitations/{invitation}", teaminvitation.Destroy).
				Name("settings.invitations.destroy")
			route.Put("/settings/team/members/{member}", member.Update).Name("settings.members.update")
			route.Delete("/settings/team/members/{member}", member.Destroy).Name("settings.members.destroy")
		})
	})
}

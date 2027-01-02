package feature_test

import (
	"net/http"
	"os"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/vite"
	"go.laravel.com/webtest"

	"app/models"
	"app/tests"
)

func assertSecurityHeaders(t *testing.T, res *webtest.Response) {
	t.Helper()
	res.AssertHeader("X-Frame-Options", "SAMEORIGIN").
		AssertHeader("X-Content-Type-Options", "nosniff").
		AssertHeader("Referrer-Policy", "strict-origin-when-cross-origin").
		AssertHeaderPresent("Permissions-Policy").
		AssertHeaderContains("Content-Security-Policy", "default-src 'self'")
}

func TestSecurityHeadersCoverPagesAndErrorPages(t *testing.T) {
	client := tests.New(t)
	user, _ := member(t, client, models.RoleOwner)

	ok := client.ActingAs(&user).Get("/").AssertOK().AssertHeaderMissing("Strict-Transport-Security")
	assertSecurityHeaders(t, ok)
	assertSecurityHeaders(t, client.Get("/no-such-page").AssertNotFound())

	_, after, found := strings.Cut(ok.Header.Get("Content-Security-Policy"), "'nonce-")
	nonce, _, _ := strings.Cut(after, "'")
	if !found || !strings.Contains(ok.Body, `nonce="`+nonce+`"`) {
		t.Errorf("the page's scripts do not carry the policy's nonce %q", nonce)
	}
}

func TestThePolicyOnlyReportsWhileViteDevelops(t *testing.T) {
	client := tests.New(t)
	hot := vite.From(client.Context()).HotFile
	if err := os.WriteFile(hot, []byte("http://localhost:5173"), 0o600); err != nil {
		t.Fatal(err)
	}

	page(client, "/login").AssertOK().
		AssertHeaderContains("Content-Security-Policy-Report-Only", "default-src 'self'").
		AssertHeaderMissing("Content-Security-Policy")
}

func TestProductionRefusesAForgedHostAndAMissingCSRFToken(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"APP_ENV": "production", "APP_DEBUG": "false", "MAIL_MAILER": "resend", "AI_PROVIDER": "anthropic", "AI_TRANSCRIPTION_PROVIDER": "openai",
	}))

	client.Get("http://evil.example/no-such-page").AssertBadRequest()
	client.Get("http://localhost/no-such-page").AssertNotFound().
		AssertHeader("Strict-Transport-Security", "max-age=31536000")
	// The test client declares its requests same-origin, so this one says it
	// comes from another site and carries no token.
	client.WithHeader("Sec-Fetch-Site", "cross-site").
		PostJSON("http://localhost/login", signIn("a@example.com", "x")).
		AssertForbidden().AssertGuest().AssertHeader("X-CSRF-Error", "token-mismatch")
}

// Whatever a signed-in person sends again and again is refused at some point.
func TestEveryChangeOfTheSettingsHasALimit(t *testing.T) {
	client := tests.New(t)
	user, _ := member(t, client, models.RoleOwner)
	ana := client.NewBrowser().ActingAs(&user)
	for path, limit := range map[string]int{
		"/settings/maestro": 10, "/settings/autonomy": 20, "/settings/kanban": 20, "/settings/workspace": 20,
		"/settings/team/visibility": 20, "/settings/team/members/0": 60, "/settings/operation": 20,
		"/settings/account": 20, "/settings/account/password": 6,
	} {
		t.Run(path, func(t *testing.T) {
			for range limit {
				if res := ana.PutJSON(path, map[string]any{}); res.Status == http.StatusTooManyRequests {
					t.Fatal("refused before the limit")
				}
			}
			ana.PutJSON(path, map[string]any{}).AssertTooManyRequests()
		})
	}
	// Changing and removing people, invited or not, share one limit.
	ana.DeleteJSON("/settings/team/members/0", nil).AssertTooManyRequests()
	ana.PutJSON("/settings/team/invitations/0", map[string]any{}).AssertTooManyRequests()
	ana.DeleteJSON("/settings/team/invitations/0", nil).AssertTooManyRequests()
}

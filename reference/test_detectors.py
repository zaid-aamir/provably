"""Unit tests for detectors.py: true positives, and the false positives found in the data."""
from detectors import detect_commit, detect_pr_meta

def tiers(h): return sorted({(t, tool) for t, tool, _ in h})
def C(msg, author="Jane <jane@x.org>", committer="GitHub <noreply@github.com>"):
    return detect_commit({"author": author, "committer": committer, "message": msg})
def P(body, author="jane"): return detect_pr_meta({"author": author, "body": body})

# --- should detect ---
assert ("A", "Claude") in tiers(C("fix\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"))
assert ("A", "Claude") in tiers(C("fix\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)"))
assert ("A", "Cursor") in tiers(C("x\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>"))
assert ("A", "Devin") in tiers(C("x", author="Devin AI <158243242+devin-ai-integration[bot]@users.noreply.github.com>"))
assert ("A", "Copilot") in tiers(C("x\n\nCo-authored-by: copilot-swe-agent[bot] <198982749+Copilot@users.noreply.github.com>"))
assert ("A", "Codex") in tiers(C("x\n\nCo-authored-by: Codex <noreply@openai.com>"))
assert ("A", "Aider") in tiers(C("aider: refactor parser"))
assert ("A", "Claude") in tiers(P("hi", author="claude[bot]"))
assert ("A", "Devin") in tiers(P("Link to Devin session: https://app.devin.ai/sessions/abc"))
assert ("B", "declared") in tiers(P("- [x] AI assistance was used during the creation of this PR."))
assert ("B", "declared") in tiers(P("- [x] I used AI to investigate the root cause and implement the fix."))
assert ("B", "declared") in tiers(P("Made with AI, reviewed by me."))
assert ("B", "declared") in tiers(P("_Authored by an AI agent on behalf of @someone_"))
assert ("B", "declared") in tiers(P("## 🤖 Agent context\n**Autonomy:** Human-driven\n**Agent:** Claude Code, Opus 5.5 wrote it"))
assert ("C", "Isaac (Databricks)") in tiers(P("This pull request and its description were written by Isaac."))

# --- must NOT detect (false positives seen in the data) ---
assert tiers(C("fix", author="Sam Attard <sattard@anthropic.com>")) == []          # human at Anthropic
assert tiers(C("x\n\nCo-authored-by: Claude Dupont <claude.dupont@gmail.com>")) == []  # human named Claude
assert tiers(C("x\n\nCo-authored-by: Devin Smith <devin@smith.dev>")) == []            # human named Devin
assert tiers(P("- [ ] I used AI to... [fill here]\n- [ ] I did not use AI")) == []      # unticked template
assert tiers(P("- [x] I have followed the AI contribution policy and fully understand the code, including any code generated with AI assistance.")) == []
assert tiers(P("You should self-review all PRs, especially if they were generated with AI.")) == []
assert tiers(P("<!-- CURSOR_SUMMARY -->\n> [!NOTE]\n> Fixes x\n<sup>Written by [Cursor Bugbot](https://cursor.com/dashboard/bugbot) for commit abc.</sup>\n<!-- /CURSOR_SUMMARY -->")) == []
assert tiers(P("<!-- If you used Claude Code, add: Generated with [Claude Code] -->")) == []  # HTML comment in template
assert tiers(P("- [x] This change affects published code, and I have generated a changeset")) == []
assert tiers(P("- [x] No.")) == []
assert tiers(P("Bumps lodash.", author="dependabot[bot]")) == []
print("all detector tests passed")

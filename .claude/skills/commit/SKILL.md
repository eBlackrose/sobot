---
name: commit
description: Commit and push Sobot changes. Use when asked to commit, push or save work to GitHub.
---

1. Run `npm run check`. Do not commit if it fails.
2. Read `git status` and the diff. The repo is public: stop if there is a key, token, real name, email, resume or saved page in it.
3. Make one commit per idea, straight to `main`.
4. Write the message the way a person would:
   - one short line, plain words, lower case start, no prefix such as `feat:`, no emoji
   - say what changed for the user or why, not which files
   - add a body only when the reason is not obvious
   - **no `Co-Authored-By`, no "Generated with", no mention of AI**
5. Push. Never force-push `main`.

Good: `fix resume upload getting stuck when chatgpt changes its layout`
Bad: `feat(profile): Implement comprehensive resume parsing enhancements`

The GitHub token never goes in a file, a remote URL or a commit.

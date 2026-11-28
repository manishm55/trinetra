# Contributing to Trinetra

Thank you for contributing to **Trinetra**!

## Workflow for Fixes & Features via GitHub

1. **Create a branch** from `main`:
   ```bash
   git checkout -b fix/short-description
   ```
2. **Make your changes** and verify both builds pass locally:
   ```bash
   cd backend && npm run build
   cd ../frontend && npm run build
   ```
3. **Commit & push** your branch:
   ```bash
   git add -A
   git commit -m "fix: concise description of the fix"
   git push -u origin fix/short-description
   ```
4. **Open a Pull Request** against `main` on GitHub describing the problem, root cause, and verification steps.

## Guidelines
- Never commit `.env` files, API keys, SSH credentials, or local `.db` / `.sqlite` files.
- Keep algorithm changes (`triangulation.ts`, `batch-localization.ts`, `SelfLocalization.tsx`) backed by reproducible test cases or ground-truth checks.

# ASO Guide

This repo keeps store listing copy in `store/` so updates are versioned alongside code.

## Source of truth

- App Store (iOS): `store/app-store/en-US/`
  - `name.txt`, `subtitle.txt`, `keywords.txt`, `description.txt`, `promotional_text.txt`
- Play Store (Android): `store/play-store/en-US/`
  - `title.txt`, `short_description.txt`, `full_description.txt`

## Apple search fields

Apple App Store search primarily indexes the app name, subtitle, and keyword field:

- Name: `store/app-store/en-US/name.txt`
- Subtitle: `store/app-store/en-US/subtitle.txt`
- Keywords: `store/app-store/en-US/keywords.txt` (comma-separated, no spaces, 100 chars max)

## Current keyword focus

Primary: AI chat, chat assistant, file chat, document chat, web search, productivity
Secondary: PDF, image, summarize, research, notes, writing, wallet login

## Update workflow

1. Refresh keyword research and update the copy in `store/`.
2. Keep the app name consistent with `app.json` `expo.name`.
3. Paste the fields into App Store Connect / Play Console before submission.
4. Localize high-volume locales after en-US is stable.

## Guardrails

- Avoid trademarked model names unless you have permission to use them.
- Do not keyword-stuff; prioritize readability.
- Ensure all claims are accurate and supported by the app.

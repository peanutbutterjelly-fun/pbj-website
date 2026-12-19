# Migration plan

Running notes for planned migrations: things to remember when we actually do them.
Add a dated note whenever a change makes a future migration easier or harder.

## Storage: Supabase Storage → S3

- **2026-12-19 (PR #192):** All photo uploading goes through two functions in
  `frontend/src/images.js`: `uploadImage` (saves a shrunk photo, returns its web link)
  and `removeImages` (deletes photos by their links). When we switch to S3, only these
  two need to change. The shrinking (`frontend/src/shrinkCore.js`,
  `frontend/src/imageWorker.js`), the instant previews and the spinner flow don't care
  where files land.
- Things the S3 setup must keep:
  - Per-person folders (`<account id>/<kind>/...`) with rules so people can only touch
    their own folder (today enforced by Supabase storage rules).
  - Public, cacheable links (`cacheControl: 31536000`) — pages store only the link.
  - `photoLinks()` in `images.js` finds our uploaded links inside saved data by matching
    the public URL prefix (`PUBLIC`). That prefix changes with S3, so old Supabase links
    in saved events/profiles must either keep working or be rewritten.
  - Size cap: stored photos are already kept under 4.5 MB and 2560px by the shrinking
    step, so S3 needs no server-side resizing.

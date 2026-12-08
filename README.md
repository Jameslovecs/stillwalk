# Stillwalk

**Keep the moment. Keep moving.** A free, private video-to-photo studio that runs entirely in your browser.

**Try it:** https://stillwalk.jamesbonds520.chatgpt.site

Upload a short video—or use the included sample—and get three suggested moments. Refine the look, crop, optionally blend nearby frames, and download a full-resolution JPEG or PNG. No account, watermark, API key, or upload server.

## What works

- Local file selection and drag-and-drop for browser-decodable videos (MP4, MOV, WebM).
- Sharpness/exposure analysis of up to 120 frames and three recommendations distributed across the clip.
- Section selection for videos longer than 30 seconds.
- Manual timeline navigation and adding a fourth, personally selected moment.
- Natural, Vivid, Golden, and Soft looks; automatic contrast, brightness, warmth, color, and detail controls.
- Original, square, 4:5, and 16:9 crops with adjustable crop position.
- Original/enhanced comparison.
- Optional motion-aware blending of up to two neighboring frames. Poor matches are rejected; moving pixels retain the reference frame.
- JPEG (95% quality) or PNG exports at available source resolution, capped at a 4,096-pixel long edge and approximately 8.4 MP.
- Responsive layout, keyboard-accessible controls, reduced-motion support, cancellation, and actionable decode errors.

## Run locally

Requires Node.js 20.11 or newer. There are **no npm dependencies to install**.

```sh
git clone https://github.com/Jameslovecs/stillwalk.git
cd stillwalk
npm start
```

Open http://127.0.0.1:4178. For a different port, run `PORT=4180 npm start`.

The app is plain HTML, CSS, and JavaScript ES modules. Serve it over HTTP or HTTPS; opening `index.html` directly with `file://` does not support module workers reliably.

## Test

```sh
npm run check
npm test
```

The Node test suite covers quality ranking, selection diversity, resolution limits, crop geometry, neutral image processing, translation alignment, match rejection, and preservation of moving regions. See [QA.md](QA.md) for the interactive release checks and browser coverage limits. GitHub Actions runs the syntax and algorithm checks on pushes and pull requests.

## Deploy for free

Everything needed to serve the product is in `dist/`. Upload that directory to any static HTTPS host. There is no build step, database, server function, environment variable, or metered inference service.

### GitHub Pages

A manual Pages deployment workflow is included at `.github/workflows/pages.yml`. In the fork's repository settings, choose **Pages → Source → GitHub Actions**, then run **Deploy GitHub Pages** from Actions. The workflow publishes `dist/` using the built-in `GITHUB_TOKEN`; do not add a personal access token to the repository. Relative asset paths also support repository subpaths.

### Sites

The current live deployment uses Sites. `.openai/hosting.json` contains the non-secret project identifier and the `dist` directory configuration. For a new independent Site, register your own project and replace that identifier. The Site's source synchronization and publication require your own authenticated Sites tooling; the app itself does not depend on it.

The public GitHub repository is a source mirror. A GitHub push runs checks; it does **not** automatically redeploy the Sites URL. Use the Sites publishing flow or the included Pages workflow to release changes.

## Architecture

| File | Responsibility |
| --- | --- |
| `dist/index.html`, `dist/style.css` | Accessible UI and responsive layout |
| `dist/app.js` | Session state, controls, previews, export, cancellation |
| `dist/media.js` | HTML video decoding, seeking, frame capture, sampling |
| `dist/engine.js` | Pure image analysis, ranking, crop, enhancement, blending |
| `dist/worker.js` | Image processing outside the UI thread |
| `dist/assets/` | Locally bundled CC0 demo and OFL fonts |
| `scripts/serve.mjs` | Dependency-free local server with media range support |

Frames are scored from Laplacian variance and exposure at a 240-pixel analysis size. Selection adds temporal and visual diversity to avoid recommending only adjacent frames. Preview processing is limited to a 1,600-pixel long edge; export uses the selected frame's available resolution within the memory cap.

Blending estimates translation on a small luminance image, rejects bad global matches, and weights neighboring pixels only when they are close to the reference pixel. It is a conservative noise-reduction feature, **not super-resolution, deblurring, a panorama stitcher, or generative fill**. It can still soften detail or produce artifacts on difficult scenes, so it is off by default and labeled beta.

## Privacy and security

- Videos are loaded using object URLs and processed in browser memory. They are not sent to a server.
- No API credentials, analytics, advertising, cookies, local storage, or user accounts are used by the app.
- Fonts and demo media are served from the same origin. The host can receive normal HTTP request metadata and may set its own security cookies.
- Starting over clears the session; closing/reloading the tab loses edits. Download photos you want to keep.
- Exported images contain only the re-encoded canvas pixels; source location metadata is not copied.
- `.env*` files are ignored. Never commit tokens, user videos, deployment credentials, or private test media.

## Limits and unfinished work

- This release does not generate unseen scenery or recover detail that was never recorded. Heavy motion blur and clipped highlights cannot be reliably fixed.
- File limit: 250 MB. Maximum analysis window: 30 seconds. The sample is a roughly 5-second, 960 × 540 CC0 flower clip; output size depends on the user's video.
- Codec support comes from the visitor's browser. H.264 MP4 is recommended. HEVC/MOV availability varies; Safari may work where another browser cannot. Unsupported codecs display an error rather than uploading for conversion.
- HDR footage is decoded by the browser and exported as standard canvas imagery; this is not a color-managed HDR workflow.
- No native app, cloud library, batch ZIP export, generative extension, rotation tool, or optical-flow stabilization is included.
- Mobile layout is verified with a 390-pixel viewport. Physical iOS/Android devices and every browser/codec combination have not been tested.
- Large videos, especially 4K with blending, can use substantial memory on older phones.

## License and credits

Code: [MIT](LICENSE). Flower video: [MDN interactive examples](https://github.com/mdn/interactive-examples/tree/main/live-examples/media/cc0-videos), [CC0 1.0](dist/assets/MDN-LICENSE.txt). DM Sans and Manrope: SIL Open Font License, with license texts in `dist/assets/`. Font files are downloaded from Google Fonts and served locally.

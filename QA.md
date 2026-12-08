# Release checks — December 8, 2026

## Automated checks

`npm run check` and `npm test` pass. Seven algorithm tests cover ranking, selection, dimensions, cropping, enhancement, alignment, and conservative blending. The test suite uses synthetic pixels and does not need a browser or external services.

## Interactive checks

Completed in the Codex in-app browser against the local release candidate:

- Sample: approximately 5.1 seconds, 31 frames analyzed, three distinct recommendations, no console warnings/errors.
- Changed to Golden, cropped to 4:5, and toggled original/enhanced comparison.
- Enabled nearby-frame blending: three aligned frames accepted on the sample.
- Downloaded a JPEG; decoded file dimensions verified as 432 × 540.
- Uploaded an H.264 portrait MOV using the actual file chooser; orientation preserved at 304 × 540.
- Tested the layout at 390 × 844 CSS pixels; document width remained 390 (no horizontal overflow).
- Moved the manual timeline to the first frame, added the moment, and downloaded a PNG at 304 × 540.
- Uploaded an invalid MP4 and observed the actionable decode error; successfully uploaded another file afterward.
- Uploaded a 35-second test video, selected seconds 31–34, and obtained photos with timestamps inside that interval.
- Uploaded a 3840 × 2160 MP4 fixture and downloaded a 3840 × 2160 JPEG. This fixture was upscaled solely to exercise the resolution/memory path; it is not evidence of super-resolution or recovered detail.
- Started and cancelled processing; the upload screen recovered without errors.

The portrait, long, and 4K fixtures are local derivatives of the bundled CC0 sample. Test exports and private media are not committed.

## Publication verification

The Sites deployment reported success at the public HTTPS URL. An unauthenticated HTTP request returned 200 with the actual application HTML, without a sign-in redirect. The source repository is public under Jameslovecs/stillwalk.

## Verification limits

This is browser-level testing, not a physical mobile device certification. Native Safari, Firefox, Android, HEVC, HDR, extremely variable-frame-rate files, and every high-memory scenario have not been exhaustively tested. Optional blending remains beta. Quality rankings are heuristic; users can choose their own moment.

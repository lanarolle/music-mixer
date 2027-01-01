# Mixroom

Mixroom is a browser-based music mixer. Add audio files from your device to arrange them into a continuous mix, preview the transitions, and export a WAV.

## Run it

Open `index.html` in a recent browser. If your browser restricts local-file audio features, serve this folder from a local web server, for example:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Deploy to Vercel

This is a static site and needs no build step. Push the project to GitHub, import its repository in Vercel, select **Other** as the framework preset, leave the build command empty, and deploy from the repository root.

## Features

- Add multiple audio files or drop them onto the mixer.
- Reorder tracks with drag-and-drop or the arrow buttons; remove tracks or clear the mix.
- Trim the beginning and end of each track and adjust its level.
- Automatically balance track loudness and add equal-power fades between consecutive tracks.
- Preview the mix and export it as a 16-bit stereo WAV.
- Tracks are kept in this browser's IndexedDB library so they can be restored next time. Trimming, level, and order are saved locally.
- Audio is decoded and rendered locally in the browser; it is not uploaded to a cloud service.

Local browser storage is free but limited by the browser and device; it does not sync across devices and can be removed when browser data is cleared. Supported audio formats depend on the browser's built-in audio codecs and available memory. Auto level is loudness balancing, not vocal pitch correction or a tempo/key detector.

This static, browser-only version does not provide a multi-user admin portal or shared upload analytics. Hardcoded admin credentials would not protect a public web app; a hosted admin portal needs server-side authentication and storage.

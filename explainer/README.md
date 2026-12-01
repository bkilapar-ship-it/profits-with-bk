# Oh, I Get It: explainer videos

Complex topics explained with everyday analogies, in several languages from one episode file.

## The everyday way: the episode editor
Open **/explainer/editor.html** on your website (for example `https://<you>.github.io/<repo>/explainer/editor.html`). It works on a phone or a laptop.

- **Change words and prices.** Pick a language tab, open a scene, and edit. The preview updates as you type. Each language has its own words and prices; the animation is shared.
- **Add a language.** Tap **+ Add language** (for example `hi` for Hindi). Every scene starts with a copy of the English, ready to translate. Telugu, Hindi, Tamil, Kannada, Malayalam, Bengali and Gujarati fonts are included.
- **Change the animation.** Change the length of a scene, reorder, duplicate or delete scenes, or add one from the library. Some scenes have their own settings, such as basket items, years and timer seconds.
- **Save.** **Save to GitHub** updates the episode file (add your token once under *GitHub connection*). The **Explainer videos** workflow then builds one video per language, plus a subtitle file and a teleprompter script. Download them from the workflow run.

Unsaved edits are kept on that device as a draft. **Download file** gives you a copy of the episode file.

## Recording yourself and making the final video
Your recordings never leave your phone (or laptop). Only their timings are saved, so the build can time each scene to your voice.

1. Open a scene and tap **🎥 Record yourself** (presenter scenes) or **🎙 Record voice** (every other scene), or **📁 Choose a file** to use a clip you filmed in the camera app. Allow the camera or microphone when the browser asks.
2. When recording: after a 3-2-1 countdown, read the lines on screen, tap **■ Stop**, play it back, then **✓ Use this take** (or **✓ Use it, record next scene ›**, or **↺ Try again**).
3. Tap **Save to GitHub**. The build (about 5 to 10 minutes) makes the animation timed to your voice, with no voice and no picture of you in it.
4. On the **same phone and browser**, tap **🎬 Make video**. It plays through once in real time, adding your voice and camera. Keep the page open and the screen on. Then **Save the video** or **Share…** (YouTube, WhatsApp, Files).

What to know:
- Recordings are kept in that browser's storage. Clearing Safari's website data deletes them, and iPhone may delete them if you do not open the page for about 7 days. Record and make the video within a few days.
- Each scene lasts as long as you speak, plus a short pause before and after; the animation stretches to fit and quiet bits at the start and end are trimmed. Each language has its own recordings. A scene with no recording keeps its fixed length and is silent.
- In presenter scenes your video sits in a rounded frame on the branded background (cropped to fit: keep your head near the middle). Your real background shows inside the frame.
- Phones make a 720p video, laptops 1080p. Long episodes (several minutes) are riskier on a phone.
- Tips: phone at eye level, face a window, quiet room. Works in Safari on iPhone and Chrome on Android or a laptop.

## Files
| File | What it is |
|---|---|
| `episodes/<name>.json` | One episode: languages, scenes, and each scene's words and prices per language |
| `episodes/index.json` | The list of episodes the editor shows |
| `channel.json` | Channel name and tagline per language |
| `engine.js` | The scene library and animation engine (the only file that needs code changes for a new kind of scene) |
| `editor.html` | The episode editor |
| `player.html`, `render.js` | Turn an episode into videos: `node explainer/render.js explainer/episodes/inflation.json [--lang te]` |
| `fonts/` | Free fonts (SIL Open Font License) |
| branch `explainer-renders` | The latest soundless video and `timeline.json` per episode and language, used by Make video (published by the build) |

## Scene library
Presenter (you on camera with a branded background), walk into a shop, tap to pay, payment journey, shopping basket, more money chasing the same goods, rising costs, and end card.
A new kind of scene (for example a padlock for an encryption episode) is a new entry in `SCENES` in `engine.js`. After that it is available to every episode and language from the editor.

## Notes
- All prices are illustrative. Keep the "illustrative" notes on screen unless you use checked official data.
- The editor page is public on your website, like the rest of the site. Your GitHub token is stored only in your browser.
- Recording is built (November 2026), with recordings kept on Bharat's device only (his choice: nothing stored in any repository). Earlier same-day versions uploaded takes to GitHub and then to a private repository; both were dropped, and no takes were ever stored.
- How it fits together: a take is `scene.lang.<lang>.take = { file, kind: video|voice, dur, in, out, store: 'device' }`. The file itself is in the browser's IndexedDB (database `oh-i-get-it-takes`), keyed by `file`. `in`/`out` = where the voice starts and ends (measured while recording, or from the sound of a chosen file). Scene length = voice + 0.3s before + 0.5s after (LEAD/TAIL in engine.js).
- The build (render.js) uses only those timings for device takes: soundless video with an empty camera frame, plus `timeline.json` (take times, camera slot, fade, and a fingerprint `sig` from `Explainer.takeSig`). The workflow force-pushes these to the `explainer-renders` branch as one commit with no history. If a real file sits in `explainer/takes/`, render.js still mixes it in itself (trim, loudness, camera frames).
- Make video (editor.html): fetches the build via the GitHub API (ref explainer-renders), checks `sig` matches the editor's current timings, then plays the build into a canvas, draws the camera video into the rounded slot with the scene fades, schedules each voice with Web Audio (loudness evened out, gentle compressor) and records with MediaRecorder. Real time; screen kept on with Wake Lock where available.
- Tested here (headless Chrome with a simulated camera and microphone): record, keep, reload (takes still there), Save (only the episode file was sent), render, Make video (23s video with voice and camera in the right places), and choosing a video file (speech start and end found correctly). Not yet tried on Bharat's real iPhone or Android phone: the first real run is the real test. Known risk carried over from the studio page: iPhone Safari froze on long takes there.
- Still open: publishing straight to YouTube from Make video (the studio page has code for this; for now use Share or Save), removing your real background, captions lined up to exact words, and a full-screen presenter layout.
- Teleprompter (26 Nov): while you record a scene, the line to read lights up in time with the animation, the next line is shown below it, a small animation plays alongside, and a Pace slider (0.6x to 1.6x) slows or speeds the prompter. The video still follows your actual voice.
- Make video on this device (26 Nov): the editor draws every frame, encodes video and sound (WebCodecs) and packs an MP4 on the phone, with your voice and camera. No GitHub build needed; GitHub is optional (Save to GitHub only stores the episode file). Camera takes also keep a separate voice-only copy (`.aud`) because phones decode that reliably. Needs iOS 17+ Safari or recent Chrome. The older build-based method is still there as a button. Muxer: explainer/vendor/mp4-muxer.js (MIT).
- Upload to YouTube (26 Nov): after Make video, a card uploads the MP4 straight from the phone (private or unlisted) with a Google sign-in. Uses the same Google OAuth client ID as the studio page (remembered under the same site storage key). Pick the Oh, I Get It channel when Google asks which account/channel. Captions upload is not done yet.

- Presenter layouts "Standing in front of the banner" (cut-out of you, no box) and "Soft edges": the cut-out uses MediaPipe selfie segmentation (vendor/selfie, Apache-2.0), run on the device by cutout.js. If it cannot start, the video falls back to soft edges. The Make video step takes longer with the cut-out.

- Step-card scenes and Shorts (Nov 2026): the `cards` scene type (engine.js) shows 2 to 4 pictures with short words, one by one; items are written as `picture | title | small words` (use / for a new line, add ! to the picture to highlight a card). Pictures are plain drawings, no brand logos. The episode `agentic-payments` uses it. An episode file can list suggested Shorts as `shorts: [{ title:{en}, scenes:[zero-based scene numbers] }]`. In the editor's Video tab, "Make Shorts" makes a vertical 9:16 video on the device from the ticked scenes (title on top, scene pictures in the middle, big captions underneath, your voice), with its own YouTube upload (#Shorts). The channel name is now "Oh, I Get It!!" (channel.json).
- Nov 2026 (later): every step-card scene shows the channel logo top-left; the `outro` scene type is the animated like / share / subscribe end scene (cursor taps Subscribe, it turns grey, the bell rings); the Make Shorts card has Start and End sliders for each ticked scene (the maker keeps only that stretch of picture and voice).
- Popups behind the presenter: the presenter scene has a Popups field (one per line: line number | picture | word); each appears when that spoken line starts and fades away, behind the cut-out picture of you. Used in the agentic-payments intro.
- Shorts speed: the Make Shorts card shows the Short's length at 1x, 1.2x and 1.5x and has a Speed choice (1x to 1.5x). Picture, captions and voice are sped up together; the voice keeps its pitch (overlap-add time stretching in editor.html, speedUp()).

## Teleprompter (recording)
Same style as the studio: the whole script is one colour and scrolls past a fixed dashed reading line (30% down the box). Speed is set in words per minute (- / + in steps of 5, 80 to 220, remembered as `exWpm`). The animation and popups follow the same clock, so they stay in step when the speed changes. Pause/Resume, Mirror and Text size are on the recorder. Popups now sit in the side margins (x 130 and 1790) so the presenter's body never covers them.

## Trim a recording, and big visuals in Side by side
- Under "Your recording" each scene now has Start and End sliders (0.05 s steps, plus - / + nudges). Moving End plays the last 3 seconds so you can stop before you reach for the camera. "Back to the automatic trim" undoes it.
- In the presenter scene with the Side by side or Circle layout, the popups lines (line number | picture | word) show BIG on the empty half, one spoken line at a time (two or three pictures sit side by side). Other layouts keep the small popups beside you.

## Animated story beside you (presenter, Side by side / Circle)
Set "Animated story beside you" to the shops story: two shops with their tags (cheapest detergent and soap, best quality milk and cheese), a person walking back and forth ("Two shops? Such a hassle..."), then the AI agent visiting both shops with ticks, filling a basket and "Paid for you". It follows the spoken lines 3 to 6 (change the start with `storyFrom` in the scene data). Lines before that still use the big popups.

## Thumbnails
Video tab, "Thumbnails" card: 1280x720 video thumbnail and 1080x1920 Short thumbnail drawn on a canvas (no external images). Your photo (default explainer/assets/bk.png, a copy of studio/assets/bk.png, or an uploaded one kept in this browser only) is cut out with the same on-device tool as the video and sits on the left or right with a glow outline. Three headline lines, a small tag, optional shopping robot, saves as PNG (share sheet on iPhone). The photo is used as it is: no edits to the face. Words are saved per episode in this browser (`ex.thumb.<id>`).

## My video in any scene, and the new end scene
- Every scene except the presenter has "My video in this scene": a round bubble (bottom right or left) or Side by side (the scene shrinks to one side, your video beside it). Recording that scene then records your camera, and Make video puts you in the frame (`cam` in the scene data, `Explainer.camSlot`).
- The end scene (outro) with three spoken lines is animated per line: a robot shopping (line 1), comments appearing (line 2), then like, share and subscribe with the bell (line 3). Headings per line: `head1`, `head2`, `heading`. With fewer than three lines it plays the old like/share/subscribe animation.

## Cards follow the script
Step cards appear when the spoken line they belong to starts (same timing as the captions, so it follows your recording). A card can name its line with an optional 4th part: `phone | Add your card | Like a wallet | 2` (line 2). Several cards on the same line come in one after another across that line. Without the 4th part the cards share the last lines in order.

## Animation matched to your voice
EXPERIMENTAL and OFF by default (it made well-timed scenes worse). Tapping "Match animation to my voice (experimental)" on a scene listens for the pauses between lines, saves `take.marks` and sets `take.marksOn`; "Back to automatic timing" undoes it. Without `marksOn` lines are spread by their length, as before. Tip: leave a short pause (a breath) between lines when you record.

## Line timing (exact sync)
- While recording a scene with several lines, tap **Next line ▶** the moment you start each new line. The animation then follows your real voice (take.marks, marksOn).
- Under every recording, "⏱ Line timing" lets you type the second where each line starts (▶ plays from just before it). "Back to automatic timing" returns to the length-based estimate, which stays the default.

## Custom Shorts (own script, own recording)
`episodes/short-robot-shopping.json` and `short-cheapest-total.json` are one-scene episodes written for Shorts. Record the scene, set the line times, then Video tab, Shorts, tick scene 1. New presenter stories (data.story): `agentshop` (you say what you need, the agent visits both shops, totals, limit, winner, question) and `compare` (two price boards, totals, winner, agent). `storyFrom` is the line where the story starts (it uses that line plus the next four).

Robot shopping Short script (29 Nov 2026): line 2 is now "That's called an agentic payment." (popup 2 label "Agentic payment") and line 6 adds that item prices differ and the agent buys from Shop B if the total is within budget. Still 7 lines, so the agentshop story (storyFrom 3) is unchanged. Line 6 is long: on a Short it fills the caption area (about 6 caption rows) for the whole line.

## Instagram Reels
Configuration > Instagram connection (account ID, token, token type, API version; stored only on the device). Video tab: "Post Reel to Instagram" under the YouTube card. Flow: the video is committed to a spare `ig-media` branch of the repo via the GitHub connection, Instagram is asked to fetch it (`video_url`), the container is polled until FINISHED, published, and the temporary file is deleted. Needs a Professional Instagram account. Unverified on a real account: browser CORS to graph.instagram.com/graph.facebook.com, and whether Instagram accepts the raw.githubusercontent.com content type (application/octet-stream).

## Motion beta (opt-in, off by default)
Tick **Motion beta** in the editor header to try it. It only changes the feel, never the timing, so your line sync is untouched.
- Smoother start and stop on all eased moves (cubic instead of quadratic).
- Scenes glide in (slight rise and scale-up with ease-out), drift very slowly while on screen, and ease out at the end.
- Captions pop in with a small overshoot, then settle.
- Scenes that carry your video stay still so the gold frame matches your camera.
Applies to the preview and the finished video. Also settable per episode with `"motion":"beta"` in the JSON. Research notes: ease-out for entrances, one focal element at a time, short anticipation, restrained overshoot, consistent easing (duck.design, motion principles guides).

## Saving line timing per scene
Scenes tab, scene with a recording, open "Line timing": **Save this scene's timing to my device** downloads a small file (`timing-<episode>-scene<N>-<lang>.json`). **Load timing from a file** puts it back (only if the scene has the same number of lines). Use it as a backup before re-marking.

## Sound effects (Shorts)
Episodes with `"sfx": true` (both Shorts) get small synthesized effects in the finished video: a pop when a popup or story step appears, soft ticks while the agent hops between shops, a coin sound when it pays, a chime when the winner shows, and a whoosh between scenes. Nothing to license, no files. They are mixed quietly under your voice. They are not played in the live preview, only in the made video. Set `"sfx": false` or remove it to turn them off.

## Voice styles (pitch change)
Under a scene's recording: **Voice in the finished video** = My own voice / Higher, lighter (+4 semitones) / Much higher, child-like (+8) / Deeper (−3). It changes only the pitch of your recording when the video is made (speed and timing stay the same), per scene and per language. It is not heard in the live preview. It is an effect on your own voice, not a different person or a text-to-speech voice.

## Write the scenes with your AI (29 Nov 2026)
Scenes tab, **✨ Write the scenes with your AI**: type a script (or leave it empty to use the words already in the scenes), tap **Copy for AI**, paste it into ChatGPT, Claude or Gemini, then paste the answer back and tap **Make scenes from the answer**. **Change it** sends the current scenes with your instruction. No server and no key; nothing is sent from the page. The answer is kept on the device (`ex.aians.<id>`), and **Undo AI scenes** brings back the scenes from before (`ex.aiundo.<id>`). Nothing goes to GitHub until Save.
- Works on the language open now. A scene whose words did not change keeps its recording, camera and other languages. New scenes get a copy of the words in the other languages, to translate. Suggested Shorts follow their scenes; ones whose scenes are gone are dropped.
- The AI is told to keep your words and add no facts, prices, predictions or hype. Check every scene anyway.
- Code: `explainer/aibridge.js`, ported from OneTake Studio's `aibridge.js` (separate repo). Same: `extract()` (reads messy answers: code fences, extra words, smart quotes, trailing commas). Different: scene types and fields come from this engine's `SCENES`, pictures from `Explainer.CARD_ICONS` (unknown ones become the nearest picture or "question", with a note). A fix to `extract()` in one copy should go into the other.

## Tube and fuel pump episodes (29 Nov 2026)
`episodes/tube-pay-later.json` ("How does the Tube charge you after you've travelled?") and `episodes/fuel-pump-check.json` ("Why does the petrol pump hold £99 on your card?"). Both are drafts built only from existing scenes (presenter, cards, outro), with two suggested Shorts for the Tube video and one for the fuel pump video. The facts were checked on 29 Nov 2026. Tube: TfL's contactless conditions of use (the fare is charged after the day's journeys, up to 3 retries within 30 days, the card is blocked on TfL until the fare is paid) and Barclays, NatWest and Barclaycard help pages (one charge per day, usually shows within 3 days, works again within about 30 minutes, still works in shops). Fuel: Which? (Jul 2021), YourMoney (Jun 2021), Forecourt Trader, Asda and National World (the £1 check, then about £99 after Visa and Mastercard rule changes rolled out 2021 to 2022, a hold not a charge, the arranged overdraft is not counted, paying in the kiosk avoids the hold). Left out because no official source was found: expired cards working on the Tube, and any figure for losses. The £120 hold appears in only one news report, so the script says "around £99".

Fuel pump episode rebuilt from Bharat's own script (29 Nov 2026, later): 10 scenes, mapped onto existing types. His "act", "story" and "compare" scenes became step cards, "bigNumber" became an end card, and the final end card became the outro. Characters, backdrops and sky from his script are not drawn yet, because the engine has no "act" scene type. New card pictures: fuel, car, scooter, receipt, globe, hotel, person, dollar. Facts checked: the $451M figure is a 2020 estimate of US fuel industry card fraud by the industry group Conexxus (Bloomberg/Fortune, Jan 2020; Atlanta Fed). The 87% figure was not found, so the script uses Visa's "chip cuts counterfeit fraud by more than 80% compared with magnetic stripe". US limits: $100 (Visa AI09801, 2020), then $125, and $175 per NACS (Jun 2022). UK hold about £99 to £100 (Which?, Asda), with £120 in one report only. Europe uses estimated authorisations, not a €1 status check (Visa AI10826), so the euro was dropped.

## Animated story scenes, from OneTake Studio (29 Nov 2026)
- `engine.js` is now OneTake Studio's engine (bkilapar-ship-it/OneTake-studio), with `icons.js` (its picture library) and `worldmap.json` (map scenes) beside it. It is a superset of the old engine: every existing episode rendered pixel-identical with both. Two pictures were added back on top of it: `fuel` and `dollar` (cardIcon). A fix to the shared engine parts should go into both copies.
- New scene types in the editor: **act** (characters act out each spoken line in a place: "Sam walks to Raj, gives Raj a card, pop up: receipt, tick"; Characters as `Name: kind`; Place, Time of day, Weather), **story** (a picture, words and motion per line: `picture | word | motion`), **compare** (two sides), **bigNumber** (one fact counted up), plus timeline, list, map, graph, diagram, science, molecule, equation, flight and travel scenes.
- Rule of thumb: descriptive or analogy lines are act scenes, data points are cards, story, compare or big number.
- Editor: the "What happens on each line" box (acts) keeps one line per spoken line, blank lines included; the storyboard box (beats) takes `picture | word | motion` per line.
- Captions: a line too long for one row now wraps onto two rows (split at the space nearest the middle) instead of shrinking until it is unreadable.
- Episodes: the fuel pump video now follows Bharat's own script layout (act scenes for the £1 mystery, the shop and the hotel; story, compare and big number for the facts). In the Tube video, step 1 (tap in at the station) and step 2 (the café tab) are act scenes, and the retries and the fare owed stay as cards.
- Weak spot: there is no petrol station or hotel lobby backdrop yet (the shop, a city street and an office stand in).

## Music and the computer voice (29 Nov 2026, from OneTake Studio)
- **Music** (Video tab, above Make video): No music / Calm / Bright / Curious / Focus, a volume slider and an optional soft whoosh between scenes. Saved in the episode as `music: { mood, vol, whoosh }`. Made on the device by `explainer/music.js` (a copy of OneTake's `music.js`: Web Audio, no files, nothing to license). It fades in and out and goes about 10 dB quieter while your recordings speak. It plays in ▶ Play, in "Make video on this device" and in Shorts; not in "Use the GitHub build instead". Measured in a test: about -24 dB on its own, about -35 dB under the voice, all four moods at the same level.
- **Computer voice in ▶ Play** (row under the preview): the phone's own voice reads each line of a scene that has no recording yet, so you can hear a script before recording it. Voice type (male, female, junior), voice and speed are kept on the device (`ex.tts`). Your own recording always wins. It is **not** in the finished video: phones do not let a website record the computer voice. Code copied from OneTake's index.html (tts* functions).
- **Copy for AI** now tells the AI to show descriptions and everyday analogies as the animated scene types (the list is built from `SCENES`, so new animated types join it by themselves) and data points (numbers, facts, steps, lists) as cards.
- Not ported yet from OneTake: music per scene, your own music files, and word-based sound effects (rain, thunder...).
- **Copy for AI and the new animated scenes (29 Nov):** the AI can now write `act` scenes (acts, cast, backdrop, sky, view) and `story` scenes (beats with picture, word and motion), plus the OneTake teaching and data types. The prompt uses OneTake's acting and teaching rules, the picture list is `CARD_ICONS` plus `icons.js`, and answers are read with OneTake's checks (backdrop and motion names, normBeat). Analogies go to `act`/`story` first, data points to cards, bigNumber, compare, list, timeline or graph.

Note (29 Nov): after a change to editor.html or any of its scripts, bump the `?v=` numbers on every script tag and the "build" label next to the episode picker, so phones load the new files and you can see which build is open. GitHub Pages can also serve the old page for up to 10 minutes after the deploy.

## Fuel pump and hotel desk animations (30 Nov 2026)
- New scene `pump` (Fuel pump flow): a car pulls up, you tap your card, the pump asks your bank, the bank answers, the hose fills the tank while the pump counts up, and the bill arrives later (or a hold, a partial approval and a stop). Steps are written as `step | spoken line`: arrive, tap, check, ok, fill, bill, stamp, question, hold, partial, stopfill, release. Every word on screen (balance, the question to the bank, the answer, the bill) is a field per language.
- New scene `frontDesk` (Hotel front desk): a reception sign, a key board, a bell and a card reader. You walk in with a suitcase and hand over your card, the reader shows OK, with a thought bubble for what the desk does not know yet, and an optional key. Steps: arrive, unknown, card, check, key.
- Both use the calm brand background (navy, gold, soft blue), one focal step at a time. Act scenes in the Tube and fuel pump videos now use the plain brand background too, not the city or the shop.
- The fuel pump video uses `pump` for the £1 mystery, the status check and the closed loophole, and `frontDesk` for the hotel.
- New scene `checkout` (30 Nov): a corner shop with shelves, a counter with a moving belt and scanner, the cashier behind the counter, and a till that counts up as each item is scanned. You come in with a basket and pay by card; the till asks the bank for that exact amount and the bank says yes. The optional `pumpq` step fades the shop back and asks the pump question (a pump between a scooter and a car: £5 or £80?). Steps: arrive, scan, pay, ok, pumpq. Items: `picture | price`. Used for "Why Pumps Are Different" in the fuel pump video.

## Shorts made for Instagram Reels, and a Reel cover (30 Nov 2026)
- Shorts are now always full-size 1080 × 1920 (phones used to make 720 × 1280); 720 × 1280 only if the phone cannot encode the bigger size.
- New vertical layout instead of a wide video in a tall frame. When you are on camera beside a story (presenter Side by side or Circle, or "Scene on the left, my video on the right"), you fill a big box at the top and the story is cropped and enlarged underneath. Every other scene sits whole in a rounded card. Small gold channel pill and the title at the top.
- Reels safe zone: no words in the top 250 px, the bottom 20% (Instagram's caption, username and music) or the right edge where the like / comment / share buttons sit. The old "Like · Share · Subscribe" footer is gone (it sat under Instagram's caption).
- Captions show a few words at a time (up to about six, split at commas and full stops), with the word being spoken in gold. Timing is by length within each line, like before.
- Post to Instagram has a "Cover picture" choice: My Short thumbnail (the Thumbnails card's Short design, with the words moved into the middle 3:4 so the profile grid does not cut them), A moment from the video (sent as thumb_offset), Upload a picture (trimmed to 9:16), or Let Instagram choose. A picture cover is put on the ig-media branch next to the video, sent as cover_url, and deleted after posting. Not yet tried on a real Instagram account.
- Tested in desktop and phone-sized Chromium with a stand-in recording; not yet on a real iPhone or Android phone.
- Scenes tab, Short episodes (short-…): under the wide editing preview there is now a live 9:16 "As a Short" preview, drawn the same way as the finished Short (your recording in the top box, story underneath, captions a few words at a time). About 4 pictures a second while playing. "Show Instagram's buttons area" shades where Reels puts its buttons and caption. At 0.0 s the scene is still fading in, so it looks dim for a moment; that is normal.
- Short layout fixes (30 Nov 2026, later): your camera box is taller and frames your face (the on-device cut-out tool finds the top of your head once per recording; a tall phone picture is shown head-to-shoulders in the middle over a dimmed copy of itself). Captions have their own band between you and the story, never over your face. The story is bigger, and the title shows once (inside the story) in that layout.
- Opening picture: "Open with my Short thumbnail" (Make Shorts card, on by default) shows the Short thumbnail design (Thumbnails card words, your real photo) for the first 1.3 s, fading out as you start speaking, so the Reel starts on a title picture instead of a plain page. The 9:16 preview in the Scenes tab shows it too.
- Poster rules (30 Nov 2026, Bharat): every poster (video thumbnail, Short thumbnail, Reel cover, the Short's opening picture, the Short's top badge) uses the channel logo (the bulb, drawn the same as in the videos, with the channel name in a dark pill), never plain text. No gold glow ring around the photo (a soft shadow only). Add a theme picture that shows the topic: Thumbnails card, "Theme picture" (Robot tapping a card, Robot with a shopping basket, or None). Robot and agent episodes default to the robot tapping a card. Follow these for any new poster.
- Scenes tab, 9:16 preview: "✅ Happy with it? Make the Reel" opens the Video tab at Make Shorts with the suggested Short picked.
- Reel layout v3 (30 Nov 2026, later): edge to edge. You fill the top (full width, from just under Instagram's top bar), captions sit in a band under you, and the story fills the full width underneath (its background runs to the bottom, under Instagram's caption). The logo badge sits on the story's top-left. For a Short episode the Video tab now starts with "📱 Make the Reel / Short".
- Reel layout v4 (30 Nov 2026, late): taller camera box (1080 × 820) so a phone held upright shows your whole head with room above it. The picture always fills the box (no side bars); the cut-out tool finds the top and width of your head and keeps the head near the top. Only when you are very close to the camera does it zoom out over a dimmed copy. Without the cut-out tool, a tall picture assumes your head starts about 20% down. The story fills the rest of the height (to about 95%).
- Story scenes (1 Dec 2026): the speech bubbles in the agentshop story ("I need:", "What else could an AI agent pay for?") and the shops story ("Two shops? Such a hassle…") now sit above the shopper's head, with a small tail pointing to it, so the whole character shows. engine.js cache number 0051.
- Cheapest shop Reel (1 Dec 2026): `short-cheapest-total` now has Bharat's updated 8-line script, word for word. The compare story adds "Buys only within your budget ✓" on the AI agent line, a small "Made-up example prices" note on each price board, and (when the story has 7 or more lines) a like / share / subscribe animation over the last two lines: a "The total, or each price? Tell me below" bubble, Like (thumb tilts, +1), Share, a cursor taps Subscribe (turns grey, "Subscribed ✓") and the bell rings; on the last line a "Full video: link in the comments" pill with a bouncing arrow. Everything sits inside the Reels safe zone (clear of Instagram's right-hand buttons and bottom caption). The robot shopping Short is unchanged. engine.js and scripts cache number 0052.

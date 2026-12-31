# Voice Meter

A web page that listens to your voice and shows, live, its pitch, size (resonance), intonation and vocal weight, plus one meter from masculine to feminine that blends pitch, size and vocal weight.

## Views

- **Fullness** (the default): a square grid of nine areas, with a heart where your voice is now and a trail of the last 3 seconds. Left to right is the meter's reading, masculine to feminine, which blends pitch, size and vocal weight. Up and down is vocal weight against size: heavy for its size (overfull) at the top, light for its size (underfull) at the bottom, full in the middle. The area under the heart is the word above the map, and size and weight are printed under it. The names describe where a voice is, and none of them is a goal. Under the map are pitch and intonation.
- **Even** and **Pitch focus**: a line chart for each of the four measures.
- **Mic level**, under the meter while listening: a live bar of how loud the mic is, with a line you can drag. Sound quieter than the line is ignored, which keeps out background noise between your words; it does not remove noise from under your voice. On **Automatic** the app sets the line itself.

The map is this app's own adaptation of the idea of the Fullness Chart by Clover Grigsby and Zheanna Erose (design by Altamira, adapted from Grigsby's "UFO-FAM" chart). It differs from the original, which sets size against weight.

## Your audio stays on your device

All analysis runs in your browser, and on the published page nothing is sent anywhere. Sound is kept only when you tap Record, only in this browser (and, under `npm run dev`, [in `assets/`](#clips-on-your-own-computer)), until you delete it. Which view you chose is kept too.

## Clips

While it listens, Record keeps up to a minute of sound together with the readings shown during it. After you tap Stop, Clips lists them: play one and the charts and meter move as they did live, with the charts starting empty, add a note, delete it, or use Save file to get the sound (WAV) and the numbers (JSON).

A clip made with an earlier version of the app keeps the words and chart scales it was recorded with, and says "Measured with an earlier version". Its numbers may not compare with newer ones: vocal weight, for one, used to be measured in a different way, and size used to be read from the room too when the voice was quiet.

Closing or reloading the page loses a clip you are still recording; the browser may ask first, but do not count on it, least of all on a phone.

Safari can erase a site's data after about a week without a visit, so use Save file for clips you want to keep.

### Clips on your own computer

Under `npm run dev`, each clip is also saved by itself to `assets/` in the project folder, as the same WAV and JSON that Save file makes (a second clip begun in the same second gets `-2`). A changed note rewrites the JSON. When the page loads, clips missing from `assets/` are saved and the others' JSON is rewritten. **Deleting a clip in the app deletes its two files.** If the dev server is stopped at that moment they stay, and the app names them so you can remove them by hand (of two from the same second, `recordedAt` in the JSON says which is which). Git ignores `assets/`, which also holds its own `.gitignore` for branches that lack that rule; these are voice recordings, so keep it that way.

The published page and builds do none of this, and neither does `npm run phone` or a dev server opened to the network with `--host`.

## What the readings are

Size is measured from resonance, the spacing of the voice's formants: wider spacing reads as a smaller size, narrower as a larger one. The size scale runs from 955 Hz spacing at the large end to 1230 Hz at the small end; very small voices sit at the small edge, and very large ones at the large edge.

The upper two formants it needs are faint in a light or quiet voice and can sink under the room's own noise, where they would give the room's size instead of yours. So size is read only while the voice stands clear of the room around both, as learned from the gaps between your words. If your voice drops under the room, the last size it could read stays on screen for about 2 more seconds of talking. After about a second and a half of voice with no size, the app says so: move closer to the mic or find a quieter room. The message stays through pauses of less than 5 seconds.

Vocal weight reads heavy under 5 dB, medium from 5 to 9 dB and light above that. The scale runs from 2 dB, its heaviest, to 18 dB; voices heavier than that end of the scale sit at its edge, as voices lighter than the other do.

The meter blends pitch (45%), size (45%) and vocal weight (10%). While size cannot be read, it fades and holds still until size is back. Intonation has its own chart but is not counted on the meter, because in our tests it did not tell voices labelled female from voices labelled male.

The readings are estimates of how a voice sounds at this moment, from a few measurements. They are not a verdict on anyone's voice or gender, and not a goal to reach. Listeners weigh more than these four things.

## Known limits

- Vocal weight depends on the microphone, the room and how you speak. It is labelled an estimate and counts for little on the meter.
- Vocal weight is read from the two lowest harmonics of your voice. A microphone or room that cuts bass, or a very different pitch, can shift it. Raising your pitch by a few semitones makes it read lighter even if nothing else changed.
- Vocal weight often has no reading on vowels like "ee" and "oo" at higher pitches. That is on purpose: it would be wrong there.
- Intonation looks back over the last 10 seconds. The figure saved with a clip uses the clip's own speech alone, all of it, so it can differ from what the chart shows.
- Vocal weight is averaged over about 2 seconds of voice, and size over up to its latest second of readable voice, from the last second and a half of voice, so they take a few seconds to follow a change. Pauses are not counted, so right after a short one they still show the voice from before it. After a silence of more than 5 seconds they start over on the charts, but the meter still mixes in the earlier voice for about 5 seconds of talking, longer if size is often unreadable.
- Size follows a voice made larger (darker) less than one made smaller (brighter), and a low voice may hardly read larger when you darken it.
- Very low, creaky voice under 65 Hz is not charted.
- With a lot of noise, or far from the mic, much of your talking may have no size. A voice with no pauses at all gives the app nothing to learn the room from, so its size is read as before.
- A mic or headset that shuts off between words hides the room from the app, so size can still be wrong there.
- A very quiet note held with no pauses can drop out after a few seconds.
- A microphone with a sample rate under 10.5 kHz cannot show size, so the meter does not start.
- A phone-quality Bluetooth headset can hide the range that size is read from, so the built-in mic or a wired one is better.
- The app keeps the screen on while listening, where the browser allows it.

## Run it

Needs Node 24.

    npm ci
    npm run dev

Then open the address it prints, ending in `/voice-meter/`. This listens on this computer only. Browsers only allow the microphone on `localhost` or over HTTPS.

### On a phone

    npm run phone

This serves the same app over HTTPS to your local network. On a phone on the same Wi-Fi, open the `Network` address it prints, ending in `/voice-meter/`. The certificate is made on your computer, so the phone warns about it once; accept it to carry on. While it runs, anyone on that Wi-Fi can open the page, and so can anyone on another network your computer has joined, such as a VPN, so stop it when you are done.

They can also ask it for files in the project folder, so don't keep renamed clips there. In this mode it refuses `docs/`, `.superpowers/`, `.git/`, `.wav` files, saved clips' `voice-clip-*` (those in `assets/` too) and the usual secret files. Everything else in the folder can still be read, including a clip you have renamed to something else ending in `.json`.

Clips are kept separately for each address: `localhost`, the phone address and a published page each have their own.

## Test it

    npm test                          # unit tests
    npx playwright install chromium   # once
    npm run e2e                       # the built app in a headless browser
    npm run build                     # type check and production build

## Debug panel

Add `?debug` to the address to see, at the bottom of the page: frames drawn per second, the age of the newest frame, audio context and microphone sample rates, audio context state, whether the mic is muted, whether the screen lock is held, microphone settings, input level, state, last stop reason and the last error. It stays on the page; nothing is stored or sent. The frame age leaves out the delay inside the device's own microphone.

## Credits

| What | By | License |
|---|---|---|
| Speech clips used in tests, from [CMU ARCTIC](http://festvox.org/cmu_arctic/) | Language Technologies Institute, Carnegie Mellon University | Free for any use with the notice kept; full text in each `test/fixtures/*/COPYING` |
| [pitchy](https://github.com/ianprime0509/pitchy), pitch detection | Ian Johnson | MIT |
| [fft.js](https://github.com/indutny/fft.js), Fourier transform | Fedor Indutny | MIT |
| [Nunito](https://github.com/googlefonts/nunito), font | The Nunito Project Authors | SIL Open Font License 1.1 |

The reading prompts are the [Harvard sentences](https://www.cs.columbia.edu/~hgs/audio/harvard.html), from Appendix C of the IEEE Recommended Practice for Speech Quality Measurements (1969).

The full license texts of everything bundled into the built app are in [public/licenses.txt](public/licenses.txt), which is published beside it.

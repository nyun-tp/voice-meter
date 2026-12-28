# Voice Meter

A web page that listens to your voice and shows, live, its pitch, resonance, intonation and vocal weight, plus one meter from masculine to feminine.

## Your audio stays on your device

All analysis runs in your browser. Nothing is recorded, saved or sent anywhere. The only thing kept is which view you chose.

## What the readings are

Estimates of how a voice sounds at this moment, from a few measurements. They are not a verdict on anyone's voice or gender, and not a goal to reach. Listeners weigh more than these four things.

## Known limits

- Vocal weight depends on the microphone, the room and how you speak. It is labelled an estimate and counts for little on the meter.
- Vocal weight is read from the two lowest harmonics of your voice. A microphone or room that cuts bass, or a very different pitch, can shift it. Raising your pitch by a few semitones makes it read lighter even if nothing else changed.
- Vocal weight often has no reading on vowels like "ee" and "oo" at higher pitches. That is on purpose: it would be wrong there.
- Intonation looks back over the last 10 seconds.
- Resonance and vocal weight are averaged over about 2 seconds of voice, so they take a few seconds to follow a change. Pauses are not counted, so right after a short one they still show the voice from before it. After a silence of more than 5 seconds they start over.
- Resonance follows a darker voice less than a brighter one, and a low voice may hardly read darker when you darken it.
- Very low, creaky voice under 65 Hz is not charted.
- A very quiet note held with no pauses can drop out after a few seconds.
- A microphone with a sample rate under 10.5 kHz cannot show resonance, so the meter does not start.
- A phone-quality Bluetooth headset can hide the resonance range, so the built-in mic or a wired one is better.
- The app keeps the screen on while listening, where the browser allows it.

## Run it

Needs Node 24.

    npm ci
    npm run dev

Then open the address it prints, ending in `/voice-meter/`. Browsers only allow the microphone on `localhost` or over HTTPS.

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

The full license texts of everything bundled into the built app are in [public/licenses.txt](public/licenses.txt), which is published beside it.

# Word War

A real-time word game for 2 to 8 people, each on their own phone. Everyone plays on the same board at the same time.

Play: <https://nrhodes1.github.io/word-game/>

One person taps **New game** and shares the QR code, link or 4-letter code. There's nothing to install and no accounts.

## How it works

Plain files, no build step and no server of our own. One phone, the host, runs the game and checks every move. The others connect straight to it over WebRTC. [PeerJS](https://peerjs.com)'s free public broker introduces them.

Every phone keeps a full copy of the game. If the host locks its phone, closes the page or loses signal, another phone takes over after about 5 to 10 seconds and the lost time is added back to the clock. `docs/js/session.js` explains how two hosts are avoided.

If a phone can't connect, switch between wifi and mobile data, or turn off any VPN. For more detail, type `wordWar.session.log` in the browser console.

Phones can be on different networks. Where a network blocks direct connections, messages go through a relay (TURN) server on a free metered.ca plan, set in `docs/js/network.js`. `RELAY=1 npm run test:browser` forces everything through it.

## Files

- `docs/js/rules.js`: the rules. `letters.js`: tile values, letter mix, power squares, starting words
- `docs/js/room.js`: players, starting and ending games
- `docs/js/session.js`: connections, rejoining, changing host
- `docs/js/app.js`, `game.js`, `board.js`: the screens
- `docs/words.txt`: the word list, which must stay sorted. Licences are in `docs/vendor/LICENSES.txt`

## Running and testing

Needs Node 20+.

    npm start               # http://localhost:3000
    npm test                # rules and players
    npm run test:browser    # real browsers over the real PeerJS broker (needs Playwright)

Add a name to run part of the browser tests, for example `npm run test:browser hostCloses`. Set `FULL=1` to play a full 3 minutes, or `GAME_URL` to test a published copy.

The screen only stays awake on https, so test on phones with the published page.

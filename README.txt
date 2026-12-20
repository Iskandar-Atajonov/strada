STRADA - Passo Sera  (online race + mouse gearbox + extra cars)

PLAY WITH FRIENDS (no commands needed)
1. Open https://app.netlify.com/drop in your browser.
2. Drag this folder (or this ZIP file) onto the page.
3. Netlify gives you a link. Open it, and send the same link to your friends.
4. In the game press O, create a lobby, and send the invite link to your friends.
   Up to 7 players. Everyone enters a name, then the host starts the race.
Note: a site you do not log in to keep is deleted by Netlify after about 1 hour.

PLAY ALONE ON YOUR COMPUTER
Double-clicking index.html does NOT work (the browser blocks it).
Open a terminal in this folder and run:  python -m http.server 8000
Then open http://localhost:8000

FILES ADDED TO THE ORIGINAL GAME
index.html        (4 script lines added at the top)
mouse-paddles.js  (mouse H-gate gearbox with neutral)
strada-mod.js     (drivable traffic cars: Livia Turismo, Rocca Q4, Borgo Furgone)
strada-online.js  (online race lobby)
peerjs.min.js     (connection library used by the lobby)

# ChessDerby

A site where you can pick umamusume characters for chess pieces.
With animated Uma Musume chess pieces for lichess.org and chess.com, the site builds a Chrome extension that replaces the chess pieces. The pieces are recorded from Uma Musume Pretty Derby, composed into sprites and encrypted. The extension decrypts them in memory and draws them to a canvas.

An unofficial fan project. The characters belong to Cygames, Inc.

Chess.com:

![The pieces moving on a chess.com board](./media/chess-com.webp)

Lichess:

<img width="2473" height="1027" alt="image" src="https://github.com/user-attachments/assets/760a2c6d-a40b-49e4-8192-28d3aab793a7" />

Website:

<img width="1609" height="982" alt="image" src="https://github.com/user-attachments/assets/9ac704b9-9d7c-4baf-8b1c-e129d2487017" />


This works by using a automated script to record the characters from the game, then composing them into sprites, if you would like your characters to be added, please contact me `@Cratior` on discord. I will not add characters from other franchises, and I will not add characters that are not in the game.

The program would technically work with any 3d model but i like umamusume and i like chess, so this is what i made, its also easy to automatie with the pretty derby game.

Ai has helped in the development of this project, but the code is written by me, automations, functionality, and testing has been done or started by me, code has been improved by ai but has been reviewed and tested by me, and the ai has not been used to generate any of the content on the site or in the extension.

## The extension

Press **Build extension** on the site, unzip the download, open `chrome://extensions`, turn on developer mode and choose **Load unpacked** on the unzipped folder. Keep that folder somewhere like Documents, and do not drop the zip onto the page: the browser then unpacks it inside its own system folder, which the updater is not allowed to write to.

**Update** in the popup asks the site it came from whether there is a newer build. If there is, a tab opens: press **Install update** and, the first time, choose the folder the extension is loaded from. The site builds the set with its newest code and characters, the extension writes the files into that folder and reloads itself. Refresh your game tab afterwards.

This fetches new code from your site, which the Chrome Web Store does not allow, so it only suits an extension loaded unpacked.

## What the protection does and does not do

Sprites are stored under meaningless names, encrypted with AES-256-GCM, decrypted in memory and drawn to a canvas. The extension's code is obfuscated. This stops casual saving and scraping. It cannot stop someone determined: the browser has to hold the key to show the pictures.

Ill comply with any takedown request from copyright holders. The site is not monetized and does not contain ads.
If you are a copyright holder and want to remove your characters, please contact me through the email address on the site.

Additional licences and refrences can be found on the websites or `/app/credits/page.tsx`

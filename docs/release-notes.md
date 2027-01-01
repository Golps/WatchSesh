# WatchSesh 1.7.11 · Ads and short disconnects

- When the room has played on without someone in an ad, a short connection drop on their side no longer pauses everyone again for the same ad. Their next ad holds the room as usual.
- The fix is in the site you connect to, so the 1.7.10 extension gets it without an update. If you host a site, [update it](railway.md#update-your-site). Versions 1.7.10 and 1.7.11 work together. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.11.

# WatchSesh 1.7.10 · More patience for ads

- The room now waits up to five minutes for someone's ad, instead of two. Whoever can control playback gets a **Continue without** button in the chat to play on sooner, and the viewer in the ad catches up afterwards. Ads on Netflix still aren't detected.
- The site you connect to sets how long the room waits, so an older site still stops after two minutes and doesn't show the button.
- When someone loses their connection and playback pauses, the chat says who it was. If a friend joins or drops out during your ad, the movie keeps its place.
- After you hide the chat with the keyboard, the focus returns to the chat button. Popup messages for a wrong password, an expired invite and a full room are clearer.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the button and the extension fixes. If you host a site, update it too for the longer wait. Versions 1.7.9 and 1.7.10 work together. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.10.

# WatchSesh 1.7.9 · Anonymous counts on WatchSesh.com

- WatchSesh.com now keeps [anonymous counts](../PRIVACY.md#counts-on-watchseshcom) of demo use, rooms created, joins from its pages and how long rooms stay open, in four broad ranges. There are no cookies, IP addresses, room codes, names, chat or titles in them. If your browser has Do Not Track on, your own actions aren't counted.
- Sites you host yourself and the extension send no counts.
- The extension works as it did in 1.7.8, so you can update it when it suits you. Versions 1.7.8 and 1.7.9 work together. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.9.

# WatchSesh 1.7.8 · Know when your site needs an update

- If you host on Railway, your dashboard now says **Update available** when a newer WatchSesh is out. Unlocking the dashboard asks WatchSesh.com which release is newest. The question contains no key, room or visitor details.
- Railway can now [install new releases for you](railway.md#update-your-site). An existing site needs one switch in Railway's settings.
- The extension works as it did in 1.7.7, so you can update it when it suits you. Versions 1.7.7 and 1.7.8 work together. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.8.

# WatchSesh 1.7.7 · Your next episode stays with you

- If you're watching alone and start another episode while your connection is down, the room moves to it when you're back. A friend who joins later starts on the same episode. This needs a site on 1.7.7; on an older site, your tab goes back to the room's episode.
- Pressing Pause while everyone is about to start together now cancels the start, even if your player is still getting into position.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the extension fixes. If you host a site, update it too for the room fix. Versions 1.7.6 and 1.7.7 work together. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.7.

# WatchSesh 1.7.6 · Better recovery after a lost connection

- If your connection drops during a skip, reconnecting no longer undoes a Play or Pause someone else pressed.
- If the connection drops while you change episodes, your tab returns to what the room is watching. If you're watching alone, you keep the episode you picked.
- If everyone else drops out, the video now pauses for the last person even when the room notices late.
- A chat message sent just as you switch rooms can't land in the new one.
- When the site replaces its video player, the new one catches up with the room right away.
- On Hulu, WatchSesh follows the right video after an ad and in more page layouts.
- Arrow keys in more subtitle and audio menus no longer count as skipping.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the extension fixes. If you host a site, update it too for the room fixes. Versions 1.7.5 and 1.7.6 work together. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.6.

# WatchSesh 1.7.5 · Fewer interruptions during movie night

- If you leave the streaming site during an ad or while the video is loading, the room no longer waits for you.
- WatchSesh no longer navigates your watch tab after you've gone to another site. Go back to the show when you're ready.
- After an ad, the room waits until your movie can actually play. If you skip or change the title during the ad, the wait carries over.
- Pressing Pause while the player is still catching up now pauses for everyone. A late pause from a video the site has replaced no longer does.
- If your friend drops out and someone new joins, the video stays paused until someone presses Play.
- The room lobby shows chat messages you missed while disconnected, and Leave works even if the extension was slow to answer.
- Hulu, Prime Video and Netflix get fixes for replaced players, shared links and late pauses.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the extension fixes. If you host a site, update it too for the room and lobby fixes. Versions 1.7.4 and 1.7.5 work together. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.5.

# WatchSesh 1.7.4 · Everyone starts together

- Pressing Play again right after a skip no longer starts the movie while a friend is still loading. The same goes for Pause and then Play. The room waits up to 3 seconds, or 10 for a new title.
- When only the host has the controls, a late Play from someone who filled in as host no longer restarts the movie after the host has come back.
- The extension loads about 70% less code on streaming pages, and it goes idle when you're not in a room.
- Leaving while offline and then coming back to the same room no longer risks losing your spot.
- The playback fixes are in the server, so update your site if you host one. The lighter extension needs the 1.7.4 ZIP. Extension 1.7.3 still works with updated sites. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.4.

# WatchSesh 1.7.3 · Steadier rooms when tabs change

- Opening another streaming service in your watch tab no longer changes the title for everyone in the room.
- After you leave a room, an invite page you still have open won’t put you back in it. Choose **Join again** when you want to return.
- A sleeping watch tab can’t hold up joining, reconnecting or leaving for more than a few seconds.
- If the host’s computer goes silent while friends keep chatting, someone else gets the controls. That used to wait for the chat to go quiet.
- On a phone, the four friends’ screens on the [homepage](https://watchsesh.com/) sit two by two. The Netflix card says what to expect with ads.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the extension fixes. If you host a site, update it too for the host controls fix. New [Railway installations](railway.md#what-the-preview-covers) use 1.7.3 and serve the same three extension downloads as WatchSesh.com.

# WatchSesh 1.7.2 · A sturdier server for hosts

- The server answers a room code it never gave out without opening a room. People joining see the same message as before. Rooms that are open during the update keep working.
- Connection limits count a home network once, also over IPv6.
- A Railway site writes the reason to its log when the server fails or can’t start. Room codes, links, addresses and keys are left out.
- We recommend this update to everyone who hosts a site. Invites, playback and permissions are the same as in 1.7.1, so there is no need to update a ZIP installation from 1.7.1.

# WatchSesh 1.7.1 · A tidier homepage

- The [homepage](https://watchsesh.com/) has one quiet row of streaming logos. Pick a service further down to see what your group needs for it.
- The four friends now watch on two laptops and two desktop computers, and have more to say when they press play.
- New [Railway installations](railway.md#what-the-preview-covers) use 1.7.1 and serve the same three extension downloads as WatchSesh.com.
- The extension works the same as 1.7.0, so there is no need to update a ZIP installation from 1.7.0.

# WatchSesh 1.7.0 · A livelier homepage and a calmer dark mode

- The [homepage](https://watchsesh.com/) shows more and says less. Pause one of four friends’ screens and they all pause. Tap a streaming service to see what your group needs for it.
- Dark mode is neutral gray with clean white text, on the website, in the demo and in the extension. Your own messages are blue. Light mode keeps its colors.
- New [Railway installations](railway.md#what-the-preview-covers) use 1.7.0 and serve the same three extension downloads as WatchSesh.com.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the new colors in the extension. Playback, invites, rooms and permissions are the same as in 1.6.1.

# WatchSesh 1.6.1 · A clearer popup

- The extension popup shows the service, such as “YouTube sesh”, until the room has a title. It used to say “Picking something to watch”, even while a video was playing.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the new label. Playback, invites, rooms and permissions are the same as in 1.6.0.

# WatchSesh 1.6.0 · Quick skips and steadier connections

- Skip as fast as you like. Tapping or holding an arrow key, or dragging the seek bar, no longer drops you from the room, pulls you back to an earlier spot or leaves everyone paused.
- Sleep, a locked phone or a new network can cut a connection without telling anyone. Website chat now notices and reconnects. A viewer who vanished stops holding up skips after two and a half minutes, and their old connections no longer fill the room.
- Lines such as “Sam paused” stay in order after a reconnect, even if your computer’s clock is off. A new room no longer opens with “You skipped ahead”. A reply to your own message says **You**.
- **Leave** no longer waits for a video tab the browser put to sleep. An invite link pasted with quotes, brackets or a full stop works. Names in website chat are easier to read, and long ones fit.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the playback fixes. They also work with a host that still runs 1.5.2. The update needs no new permissions and keeps your paired host and room. The player tab may reload.
- Existing invites still work. Existing installs and independent servers keep their own versions.

# WatchSesh 1.5.2 · Text chat beside the movie

- The [extension sidebar](../README.md#inside-a-room) and [demo](https://watchsesh.com/#inside) show synced playback, text messages, replies and profile pictures. The host dashboard focuses on creating a room.
- Existing invites still work. The update keeps your paired host and room. The player tab may reload.
- [Update a ZIP installation](self-hosting.md#install-the-extension) to get the new interface. Existing installs and independent servers keep their own versions.

# WatchSesh 1.5.1 · A shorter setup guide

- The homepage gives each sentence its own line on phones. **Host your own** keeps the Railway account requirement up front. Open **Setup guide** to see one illustrated step at a time or expand **Free plan and limits**.
- On a paired Railway dashboard, the updated extension offers [help starting a room](railway.md#if-you-cant-start-a-room) when it can’t reach the service. Only Railway can confirm a usage limit. No new permissions are needed.

# WatchSesh 1.5.0 · Railway hosting preview and a simpler demo

- The 1.5.0 packages use the same site permissions as 1.4.0. Existing invitations and self-hosted servers keep working.
- After a browser restart, an invite now waits for the server to confirm a saved spot before opening the video. If the room has ended, the invite stays open and explains how to get a new link.
- [Host your own](https://watchsesh.com/host) opens the WatchSesh template on Railway. Confirm deployment in your own workspace and follow the guide to connect your site. Guests still use the extension and your full invitation. See [plan limits, what was tested and what remains unverified](railway.md). This preview supports playback and text chat.
- Current Cloudflare sites keep their own invitations and room data. There is no server migration or change to pairing permissions. The watch party demo keeps the movie and sidebar on both desktop and mobile. The manual scenario selector has been removed.
- On a generated Railway HTTPS address only, WatchSesh can retry transient startup failures during discovery, access checks and initial socket setup. It does not repeat a room command or chat send. A gateway error before the page loads can still require reopening the full invitation.

## Previously shipped · WatchSesh.com guest invites

[WatchSesh.com](https://watchsesh.com/) offers **Host your own** and **Get the extension**. Guests use the full invitation from their host to join and chat in the desktop extension. The homepage no longer asks for a room code.

- Existing links ending in `/join#room=…` still work. Keep the invite open while you [install and connect](../README.md#connect-the-extension). If you already connected to that host, open the link to return to your room.
- On a phone, choose **Copy invite link** and open it on your computer. [Help with invitations](self-hosting.md#if-an-invitation-wont-open)
- Only the official website’s guest experience changes. Existing independent servers and new sites installed by **Copy AI setup prompt** from [v1.4.0](https://github.com/Golps/WatchSesh/releases/tag/v1.4.0) keep browser chat and room codes on their own addresses.

Those [1.4.0 sites](self-hosting.md#existing-cloudflare-sites-and-developer-tools) run on Cloudflare. The setup computer can be switched off. Hosts keep their dashboards, rooms and existing invitations. Guests can use the same 1.4.0 extension. No room migration or new permissions are required.

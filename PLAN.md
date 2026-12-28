# PBJ Teaser Website — Plan

## The Goal
Build the skeleton of the full PeanutButterJelly.fun site (not a single page) so visitors get our vibe right away. Give them specific things to look forward to, so they stay excited instead of signing up and forgetting us. After signing up, people are pointed to our Instagram and told to watch for dates.

## Who It's For
**Guests:** 20–32-year-olds in Mumbai who spend ₹500–3,500 on a night out but find good small events only by luck.
- At launch: college students (18–23), young working people (24–32), couples (22–35), newcomers to Mumbai (moved here in the last 2 years)
- Later waves: serious hobby learners, parents (30–45, kids aged 4–12)

**Hosts and partners:**
- Paid hosts: solo teachers and artists, studios and small venues, clubs and groups, brands
- Free listings: everyday users with a spare ticket or a group plan (home addresses allowed: the host’s choice and 100% their responsibility)
- Partner program: venues (free repeating listings, "PBJ Partner" badge, we fill their quiet weekday slots) and brands (sponsor "PBJ Originals" nights, priced per event)

## The Site, Tab by Tab
Six folder tabs: **Home, Events, About, List Your Event, Meet Our Hosts, Know More.**
- Computers: tabs along the right edge; hovering shows the full label.
- Phones: tabs stacked close together at the top with part of each label showing. Tap to peek (the tab slides out to show its full label), tap again to open. Switching tabs feels like shuffling through folders.

**Home** (top to bottom)
1. Loading screen (first visit only): jelly-purple screen with "ooze the fun" swirls into a gooey hole like a jelly black hole, then the hero swirls back out of the hole
2. Hero: our mascot, front and centre. Home ends here; scrolling on past the built sandwich opens Events.

**Events:** "PBJ-approved events happening around you until we mine exclusive hidden gems for you."
- Curated picks from around Mumbai (not everything), filterable by neighbourhood, price (low to high), date and category
- Each event gets a PBJ-style card in our own words, using only photos we have permission for
- A "Go to event" button links out (to the host's own page or Instagram where possible), next to a "Get notified about events like this" signup
- On computers, the "Go to event" button follows the cursor over each event card (see "No Art shop cursor" in INSPIRATION.md); on phones it's a normal button on the card. Later, PBJ's own events get an "I AM IN" button that works the same way.
- We add events by hand through a simple form or spreadsheet (no code). Events hide themselves automatically once their date has passed.

**About:** the story behind PBJ and the founders' details.

**List Your Event:** who can list, a peek at "how to list" (design to be decided), a few rules (including that home venues are the host’s own responsibility) and a host interest signup.

**Host sign-up and event form (new):** the host dashboard is only reachable after someone signs up and fills out the event form. On List Your Event, the button first asks them to sign up. Once signed up, they see a form to enter details about the event they want to list, plus the option to book a call with us if they're seriously considering becoming one of our pilot hosts. Only after that do they get into the dashboard.

**Meet Our Hosts:** an endless, draggable grid of 3D magazine covers, one per host. Tapping a cover grows it to the middle while the others drift away, then the magazine opens wide and people tap to flip its pages (cover, host profile, past events, current events, then teasers of future events; each host's page count varies). Built (blank) in `src/hosts.js` and `src/magazine.js`; the details and design come later. The partner-program pitch ("Be Our Partner") moves elsewhere for now.

**Know More (was Our Secret):** three cards stacked at the centre (For Hosts, For Brands, For Spontys). A small [next] button shuffles the card behind to the top; tapping a card widens it into a full page laid out like offlyn.life (hero, perks strip, numbered feature cards, how it works, FAQ, closing call to action). Built in `src/knowMore.js` and `src/knowMore.css`; the copy is placeholder (no fees or numbers promised). Buttons on the pages jump to List Your Event on the matching role.

## Must-Haves (all needed for launch)
- All six tabs working, with the folder effect on computers and phones
- Every page with the content above
- Working email signups, feeding two lists: **guests**, and **hosts and partners**
- The 3D sandwich mascot that builds itself as people scroll (needs a 3D artist, so find one early)
- Smooth scrolling on computers (Lenis); normal touch scrolling on phones
- The intro spinning in, line-by-line text effects and the folder-shuffle animation
- Works well on phones and loads fast on mobile data

## Must Do Before Launch: posts, photos and terms
Decided by the owner on 8 Dec 2026. All three are needed for launch.
- [ ] **Save posts online, with their photos.** Today a post stays in the browser where it was made, so nobody else sees it. Others should see it (following the private account setting), people can delete their own posts and photos, anyone can report one and the team can take it down. Limit photo size and number. Then add "a friend posted" to Friends activity, at most one a day per friend. Also notify the author when someone comments on their post: the Notifications settings already promise this.
- [ ] **Photo settings on the Privacy screen** (after posts are online): "Feature my photos on PBJ's socials", with "all my photos" or "only photos with no faces of people". Suggested: off by default and credit the member by username.
- [ ] **Say it in the terms:** how PBJ may use members' photos on its socials, and how to switch it off. The terms and privacy pages still have to be written (Settings > Legal says "coming soon").

## Where Email Signups Go
- **Events:** "Get notified about events like this" on each event card (guest list)
- **List Your Event:** host interest signup (hosts and partners list)
- **Our Secret:** a "reach out" contact button instead of a signup

## Building Steps
(Ticks updated 11 Dec 2026 to match what is actually built.)
- [x] 1. Starting project (Vite, GSAP, Lenis, Three.js)
- [x] 2. The six folder tabs (done as layered paper folders: curved shoulders, grain, soft shadows, open folder merges into the page; hover on computers, tap to peek / tap to open on phones)
- [x] 3. Home page sections in order
- [ ] 4. The other five tabs: all built and working. Still to fill: real hosts in Meet Our Hosts (covers are blank) and final words for Know More (placeholder copy, no fees yet)
- [x] 5. Effects: "ooze the fun" loading screen, intro spin-in, line-by-line text, uneven-gap text, cursor-following button
- [ ] 6. Events page: cards, filters, hosts add events from their dashboard, old events hide by themselves. Still to do: real events (cards say "Coming soon" next to made-up samples)
- [x] 7. Email signups (guests list; hosts and partners list)
- [x] 8. Sandwich mascot (now built from the owner's four photos: bread, jelly, peanut butter, bread; a real 3D sandwich wrapped in the photos (each photo cut into a solid slab and projected back on), so it stays 3D from every side; same scroll animation as the earlier 3D version: layout, drops, camera follow and 360-degree spin; click to wobble). Built; approved by the owner on 15 Dec 2026
- [ ] 9. Phone version rounds (mostly done; small fixes ongoing)

Also built since the plan was written: accounts and sign-in, profiles (private or public), follow, comments on events and posts, tickets with QR codes, group chats, notifications, the host dashboard and the team's back office. These save to the database.

Still stand-ins (look real but aren't yet):
- [ ] ID check for Sponty plans: finishing the check marks people verified straight away. Pick a real ID-check service.
- [ ] Emails and texts to guests who bought without an account: saved, not actually sent.
- [ ] Fees and payouts in the host dashboard: placeholder lines until the owner decides PBJ's terms.
- [ ] Before launch: write an engineer guide (how to run the site, what each file does, what's unfinished), label the "version 1" point in GitHub, and have an engineer review it (optional short check-in earlier, once the main pages are built)
- [ ] 10. Launch on PeanutButterJelly.fun (only when desktop and phone are both ready, and the "Must Do Before Launch" list above is done)

## Not Building Yet
- Spin-off Events section (later, once we've handpicked and organised our own events)
- Partner Hosts list with a profile page for each host (later, once we have partners on our roster; see "No Art Music Week artist page" in INSPIRATION.md)
- Taking real payments for tickets (the payment screens are being built ahead; no money is taken yet)
- Curator program (3rd wave)
- Sections for hobby learners and parents (2nd and 3rd waves)
- AI helper to catch events cancelled before their date
- Personal "Lists for you" (2nd wave, unless the owner brings it into launch): suggest events and people from each person's loves, likes, saves, events joined, follows and the kinds of events and posts they open. Simple scoring first, no AI; new people keep PBJ's own lists until they have some activity. For now "Lists for you" stays as PBJ's staff-picked lists. "Don't miss these" stays PBJ's own picks for everyone.
- Pop-ups on phones (push notifications): dropped from the website by the owner (#128, closed). Later, only with a PBJ mobile app. The website keeps the bell and Notifications page.
- Dark theme (decided 22 Dec 2026): the Deep Jam dark palette stays post-launch. The variables exist in `frontend/src/style.css`, but nothing switches `data-theme="dark"` on, and the account, dashboard and event pages aren't themed for it yet. Before wiring any toggle, those three stylesheets must be themed too, or the app pages will stay light inside a dark shell.
- Meet Our Hosts content: the tab's grid and page-flip are built, but all 30 covers are blank until the owner supplies the real host roster (names, photos, blurbs). Content, not code.

## PBJ account (was "Spontys dashboard"; built: first version)
Page `account.html`, at the address `/account` (old `/spontys.html` links forward there) (`src/spontys.js`, `src/spontysScreens.js`, `src/spontys.css`), modelled on the Corner app (see INSPIRATION.md). Bottom bar: **For you** (feed with filter tags, invite card, what you missed, lists, top hosts), **Messages** (empty state), **Search** ("Ask FUN": emoji suggestion cards, then a hand-drawn Mumbai map with numbered pins, a chat sheet that shows its steps with a progress bar, big result cards, thumbs up/down, "more events we considered", "find more" and follow-up chips; all over the Events lineup), **Profile** (list tiles, Edit Profile with photo crop, Settings) and a round **+** menu (create a post works; lists and imports are "coming soon"). Events shown are the sample lineup in `src/eventsData.js`. Everything is kept in the browser until accounts and a database exist. **People and the thread:** `src/people.js` holds 15 made-up accounts (one badge each: PBJ Select Host, Professional Host, Newbie Host, Sponty Planner, Here For The Vibes), their hosted and attended events and a thread of posts (event announcements, spontaneous plans with an "I'm in" button, recaps). The For you feed is that thread; every name opens a profile at `#/u/handle` with Follow, Hosted and Attended; people pick their own badge in Edit profile. Not linked from the website yet.

## PBJ account Messages: host updates and group chats (built: first version)
Only hosts send official updates, for events you hold a ticket for. Buying a ticket opens that event's group chat (`frontend/src/chats.js` holds the rules, `frontend/src/spontysChats.js` the screens). An update lands in the chat the moment it is posted. A logged-in member also sees it as an "Updates for you" card on For you, a badge on the bell and a dot on the Messages icon; a guest buyer gets it at the email or number saved in the browser when they bought (the "outbox", for a backend job to send). On the For you thread, "I'm in" on a sponty plan is a request: once the planner accepts, you are added to the plan's group chat with the others going. Stand-ins until the backend exists: everything is kept in the browser, the planner's Accept is automatic after a few seconds (`DEMO_AUTO_ACCEPT`), and no email or text is actually sent. Next: a "Send update" button for hosts in the host dashboard, the planner's Accept list, and the guest contact form on the public ticket page.
Update: group chats are read-only for everyone except the host (or sponty planner). The host or planner can send one optional quick question at a time (2 to 4 tap-to-answer options and, if they allow it, a short note); everyone sees the counts after answering, names and notes stay with the asker. Members can also send one short private "last-minute doubt" (160 characters, 3 per chat) that only the host or planner sees; they answer the group with an update marked "answering questions from the group". Letting members write in plan chats was tried and removed for now.
Host and planner screen (built, demo view): `#/manage` lists the chats you run; `#/manage/<chat>` (`frontend/src/chatConsole.js`) lets a host or sponty planner send an update, read members' last-minute doubts (with names), tick the ones an update answers and post it, set a doubt aside, send one quick question (2 to 4 options, optional note), watch the counts and notes, and close it. It currently opens any chat in the browser; once accounts exist it should only list the chats you host or plan. Next: put the same screen in the host dashboard, and make members' doubts and answers arrive from the backend.

## Rules decided by the owner (15 Nov 2026): who can do what
- **Accounts.** Every host and every Sponty planner has their own account with us. Anyone with an account can list an event through the My Events dashboard. Only the **PBJ Select** badge is decided by the PBJ team.
- **Sponty plans are events** whose event type is "Sponty Plan" in the My Events dashboard. Free tickets only; the ticket is the proof of RSVP.
- **One-time identity check** by a third-party service is mandatory for planners who list a plan and for people who say "interested" or "I'm in" on a plan. Until a service is connected the team marks people verified by hand.
- **The planner decides who joins**, even for a free spot. By default they approve each person (safety). They can switch on **auto-approval** (first come, first served) when they only care that someone comes. The requests and guest list live in the My Events dashboard on each Sponty event (a Requests page with Accept and Decline, and spots left).
- **Browsing is open.** People can search and browse events without an account. An account is recommended (and needed for Sponty plans) so payments and bookings are easy to find. Paid events can be bought as a guest.
- **Group chats:** only the host or planner posts (updates, quick questions); members can send private doubts. "Personalised messages" means the host's or planner's own typed updates to the group chat; there are no one-to-one messages.
- **Credits (later):** people pay a one-time fee for a bundle of 3, 6 or 10 credits to join Sponty plans, shown as a number. A credit is spent when the planner accepts the person. Declined or withdrawn before acceptance: nothing is spent.
  - Planner cancels the plan, no-shows or backs out last minute, at any time and for any reason: every accepted person gets the credit back.
  - Person cancels more than 24 hours before the event: credit returns. Within 24 hours: credit is lost.
  - Still to settle: bundle prices, and whether credits expire.

// What a new event starts with: the house terms, and the categories with their sub categories.
// Shared by the host dashboard and the post sheet's "I'm hosting" and "Sponty plan" (spontysPost.js), so both make the same kind of event.

export const DEFAULT_TERMS = `<ul>
<li>Please keep your ticket or booking confirmation ready for check-in. Arrive on time so entry stays smooth.</li>
<li>Carry a valid government photo ID for identity and age checks.</li>
<li>Alcohol is served only to guests of legal drinking age, as per the venue's policy and the laws of Maharashtra.</li>
<li>Guests may be photographed or filmed at the event, and the organizer may use these recordings for promotion.</li>
<li>The organizer may refuse entry to, or remove, anyone who is disruptive, unsafe or breaks these terms.</li>
<li>Tickets are non-refundable and non-transferable unless the organizer says otherwise.</li>
<li>If the event is cancelled or changed, the organizer will tell guests how tickets will be handled.</li>
<li>Please do not bring dangerous objects such as weapons, fireworks or laser devices to the venue.</li>
</ul>`;

export const CATEGORIES = {
  // Each category has plenty of sub categories: the words people actually search for
  "Music": ["Live gig", "DJ night", "Open mic", "Classical & jazz", "Indie", "Hip-hop", "Devotional & folk", "Karaoke", "Acoustic session", "Ghazal & qawwali", "Rock & metal", "Electronic", "Bollywood night", "Jam session", "Vinyl listening"],
  "Comedy": ["Stand-up", "Improv", "Open mic comedy", "Storytelling", "Roast night", "Sketch comedy", "Hindi stand-up", "Crowd work", "Comedy & dinner", "Newbie night", "Bilingual comedy", "Late-night laughs"],
  "Art & Culture": ["Gallery walk", "Exhibition opening", "Heritage walk", "Museum night", "Art talk", "Street art tour", "Photography show", "Sculpture", "Folk art", "Cultural evening", "Indie film art", "Zine launch", "Artist studio visit"],
  "Art & craft": ["Pottery", "Painting", "Printmaking", "Crochet & textiles", "Calligraphy", "Photography walk", "Sketching", "Jewellery making", "Linocut", "Candle making", "Embroidery", "Macrame", "Resin art", "Block printing", "Journaling"],
  "Creative Meetup": ["Sketch meetup", "Writers circle", "Designers meetup", "Makers night", "Illustrators hangout", "Creative co-working", "Show and tell", "Portfolio review", "Collab jam", "Open studio", "Craft and chat", "Zine making"],
  "Open Mic": ["Singers", "Poets", "Comedians", "Storytellers", "Musicians jam", "Spoken word", "Beginners welcome", "Acoustic open mic", "Hindi open mic", "Rap cypher", "Instrument swap", "Sign up on the night"],
  "Poetry": ["Spoken word", "Slam poetry", "Hindi kavita", "Urdu shayari", "Poetry reading", "Open verse", "Book launch", "Haiku", "Ghazal evening", "Words & wine", "Marathi kavita", "Poetry workshop"],
  "Food & drink": ["Tasting", "Supper club", "Cooking class", "Coffee & chai", "Cocktails", "Street food walk", "Baking", "Wine tasting", "Beer tasting", "Whisky night", "Brunch", "Potluck", "Dessert crawl", "Vegan eats", "Regional thali"],
  "Supper Club": ["Home dinner", "Chef-led dinner", "Pop-up kitchen", "Multi-course meal", "Communal table", "Themed dinner", "Regional cuisine", "Rooftop dinner", "Vegetarian dinner", "Dinner with strangers", "Farm-to-table", "BYOB dinner"],
  "Chef's Table": ["Tasting menu", "Meet the chef", "Live kitchen", "Wine pairing", "Seasonal menu", "Fine dining", "Omakase", "Chef collab", "Kitchen counter", "Degustation", "Limited seats", "Dessert course"],
  "Coffee": ["Cupping", "Latte art", "Brew workshop", "Specialty coffee", "Coffee & books", "Filter coffee", "Cold brew", "Barista basics", "Coffee crawl", "Chai vs coffee", "Roastery visit", "Coffee & conversation"],
  "Movie": ["Indie screening", "Classic film", "Short films", "Documentary", "Outdoor cinema", "Silent film", "Director Q&A", "Film club", "Bollywood retro", "Horror night", "Anime night", "Rooftop movie"],
  "Theatre": ["Play", "Monologue", "Musical", "Street play", "Improv theatre", "Drama workshop", "Staged reading", "Puppet show", "Mime", "Backstage tour", "Hindi natak", "Marathi theatre"],
  "Dance": ["Salsa", "Bachata", "Hip-hop dance", "Bollywood dance", "Contemporary", "Kathak", "Garba", "Swing", "Dance social", "Beginner class", "Freestyle jam", "Zumba", "Tango", "Ecstatic dance"],
  "Nightlife": ["Club night", "Rooftop party", "Themed party", "Silent disco", "Day party", "Techno", "House music", "Pub crawl", "Live DJ", "Ladies night", "Neon night", "After-party", "Karaoke night"],
  "Party": ["House party", "Rooftop party", "Pool party", "Beach party", "Birthday bash", "Theme party", "Costume party", "Festive party", "New Year's Eve", "Holi party", "Garden party", "Glow party", "College party"],
  "Pet Meetup": ["Dog meetup", "Puppy playdate", "Cat cafe", "Adoption drive", "Pet photoshoot", "Dog training", "Pet-friendly brunch", "Walk with dogs", "Rescue stories", "Pet parents", "Doggy yoga", "Breed meetup"],
  "Networking": ["Founders mixer", "Startup meetup", "Career circle", "Freelancers meetup", "Women in business", "Creators connect", "Industry mixer", "Coffee roulette", "Speed networking", "Mentor hour", "Investor meet", "Alumni meet"],
  "Social Mixer": ["Meet new people", "New in town", "Ice-breaker games", "Speed friending", "Solo-friendly", "Wine & mingle", "Rooftop mixer", "Expat meetup", "Weekend hangout", "Friends of friends", "Intro-friendly", "Mixer & music"],
  "Dating / Singles Mixer": ["Speed dating", "Singles night", "Blind date", "Date night", "Matchmaking", "Dating game night", "Queer mixer", "30+ singles", "Coffee date", "Love & wine", "Compatibility games", "Meet your match"],
  "Community Meetup": ["Neighbourhood meetup", "Local group", "Book swap", "Clean-up drive", "Volunteer meetup", "Community dinner", "Interest group", "Skill share", "Town hall", "Cultural meet", "Student meetup", "Weekend gathering"],
  "Outdoor": ["Beach clean-up", "Sunrise walk", "Picnic", "Sunset watch", "Bird watching", "Trek", "Nature walk", "Kayaking", "Stargazing", "Cycling ride", "Fort visit", "Monsoon walk", "Mangrove walk"],
  "Camping": ["Overnight camp", "Lakeside camping", "Bonfire night", "Tent stay", "Glamping", "Beginner camping", "Stargazing camp", "Weekend getaway", "Campfire stories", "Trek & camp", "Family camping", "Monsoon camping"],
  "Fitness": ["HIIT", "Bootcamp", "Strength training", "Cardio", "Calisthenics", "Pilates", "CrossFit", "Boxing", "Functional training", "Zumba", "Mobility", "Outdoor workout", "Beginner fitness"],
  "Run Club": ["Morning run", "5K", "10K", "Half marathon prep", "Beginner runners", "Sea-link run", "Trail run", "Pace groups", "Run & brunch", "Night run", "Charity run", "Sunday long run"],
  "Sports": ["Football", "Cricket", "Box cricket", "Badminton", "Tennis", "Basketball", "Volleyball", "Pickleball", "Table tennis", "Swimming", "Frisbee", "Skating", "Padel", "Turf game"],
  "Board Games": ["Strategy games", "Party games", "Card games", "Catan", "Beginner friendly", "Cooperative games", "Tabletop RPG", "Dungeons & Dragons", "Chess night", "Ludo & carrom", "Game cafe", "Tournament", "Mystery games"],
  "Gaming": ["Console night", "PC LAN", "Mobile esports", "FIFA tournament", "Valorant", "Retro arcade", "Co-op games", "Game jam", "Cosplay gaming", "Speedrun", "Fighting games", "VR gaming", "Casual play"],
  "Quiz & Trivia": ["Pub quiz", "Movie quiz", "Music quiz", "General knowledge", "Bollywood trivia", "Team quiz", "Sports quiz", "Harry Potter quiz", "History quiz", "Picture round", "Quizzing league", "Beginner quiz"],
  "Books & Reading": ["Book club", "Silent reading", "Author talk", "Book swap", "Poetry & prose", "Library night", "Comics & manga", "Reading marathon", "Writers workshop", "Book launch", "Fiction circle", "Non-fiction club"],
  "Workshop": ["Hands-on class", "Beginner workshop", "Weekend workshop", "Skill session", "DIY workshop", "Creative workshop", "Kids workshop", "Corporate workshop", "Photography workshop", "Writing workshop", "Cooking workshop", "Craft workshop", "Learn something new"],
  "Wellness": ["Yoga", "Breathwork", "Sound bath", "Meditation", "Reiki", "Ice bath", "Sauna", "Journaling circle", "Mindfulness", "Ayurveda", "Self-care Sunday", "Stretch & restore", "Digital detox", "Mental health circle"],
  "Spirituality": ["Kirtan", "Satsang", "Meditation retreat", "Gita study", "Sufi evening", "Full moon circle", "Tarot", "Astrology", "Chanting", "Silent retreat", "Temple walk", "Interfaith dialogue"],
  "Pop-up": ["Pop-up shop", "Pop-up dinner", "Pop-up cafe", "Brand launch", "Designer pop-up", "Limited-time store", "Pop-up bar", "Capsule collection", "Home-brand showcase", "Collab pop-up", "Sample sale", "Studio sale"],
  "Market": ["Flea market", "Thrift swap", "Art fair", "Zine fair", "Farmers market", "Night market", "Handmade market", "Vintage market", "Craft bazaar", "Plant market", "Christmas market", "Book market", "Food bazaar"],
  "Fashion & Thrift": ["Clothes swap", "Thrift pop-up", "Fashion show", "Upcycling", "Styling session", "Vintage fashion", "Sustainable fashion", "Designer sale", "Sneaker meet", "Textile talk", "Saree swap", "Jewellery showcase"],
  "Masterclass": ["Chef masterclass", "Photography masterclass", "Music masterclass", "Acting masterclass", "Writing masterclass", "Business masterclass", "Design masterclass", "Cocktail masterclass", "Art masterclass", "Film masterclass", "Expert-led", "Limited seats"],
  "Talk / Panel": ["Fireside chat", "Panel discussion", "TED-style talk", "Q&A session", "Founder story", "Author conversation", "Expert talk", "Debate", "Open forum", "Industry talk", "Lecture", "Podcast live", "Storytelling talk"],
  "Bar Lectures": ["Science at the bar", "History over drinks", "Philosophy pub talk", "Economics & beer", "Space talk", "Psychology night", "Mythology & mocktails", "Art history", "Tech talk at the bar", "Wine & knowledge", "Law & liquor", "Cocktails & curiosity"],
  "Tech & Startups": ["Hackathon", "Demo day", "AI meetup", "Founders circle", "Product talk", "Coding night", "Design & tech", "Pitch night", "Web3 meetup", "Open source", "No-code", "Startup mixer"],
  "Treks & Travel": ["Day trek", "Sunrise trek", "Monsoon trek", "Weekend getaway", "Backpackers meetup", "Travel stories", "Road trip", "Fort trek", "Waterfall trek", "Solo travellers", "Heritage trail", "Photo walk"],
  "Festival": ["Music festival", "Food festival", "Film festival", "Literature festival", "Cultural fest", "Art festival", "Street festival", "Diwali", "Ganesh Chaturthi", "Holi", "Navratri", "Comedy fest"],
  "Kids & Family": ["Kids workshop", "Storytime", "Family day", "Teen meetup", "Craft for kids", "Parent circle", "Puppet show", "Science for kids", "Kids' cooking", "Playdate", "Family picnic", "Holiday camp"],
  "Volunteering": ["Beach clean-up", "Tree planting", "Food drive", "Animal shelter", "Teach & mentor", "Blood donation", "Charity run", "Fundraiser", "Community kitchen", "Donation drive", "Cleanliness drive", "Skill volunteering"],
  "Language Exchange": ["Hindi practice", "English conversation", "French meetup", "Spanish meetup", "Japanese meetup", "German meetup", "Marathi practice", "Tamil practice", "Polyglot night", "Conversation cafe", "Beginner friendly", "Tandem partners"],
  // Festive, seasonal and out-of-the-box plans
  "Potluck": ["Bring a dish", "Themed potluck", "Vegetarian potluck", "Rooftop potluck", "Regional potluck", "Dessert potluck", "Dinner with strangers", "Recipe swap", "Brunch potluck", "Festival potluck", "Office potluck", "Park picnic potluck", "Games & potluck"],
  "Diwali Parties": ["Diwali card party", "Teen patti night", "Rangoli workshop", "Diya painting", "Diwali brunch", "Ethnic wear party", "Diwali mela", "Sweets & mithai tasting", "Lantern night", "Firecracker-free Diwali", "Diwali potluck", "Rooftop Diwali", "Friends & family Diwali", "Diwali pop-up"],
  "Halloween": ["Costume party", "Horror movie night", "Haunted walk", "Pumpkin carving", "Spooky supper", "Zombie run", "Ghost stories", "Scary escape room", "Witches' night", "Halloween rave", "Trick-or-treat for kids", "Face painting", "Monster mash", "Haunted house"],
  "Christmas & Winter": ["Christmas market", "Carol night", "Secret Santa", "Cookie baking", "Plum cake workshop", "Tree decorating", "Winter picnic", "Christmas brunch", "Midnight mass walk", "Ugly sweater party", "Hot chocolate night", "Gift swap", "Christmas pop-up"],
  "New Year's Eve": ["Countdown party", "Rooftop NYE", "Beach NYE", "Beach bonfire", "House party NYE", "Dinner & midnight", "Live DJ NYE", "Silent disco NYE", "Sunrise on 1 January", "Resolution workshop", "Fireworks view", "NYE brunch", "Couples NYE"],
  "Holi": ["Holi colours party", "Organic colours", "Rain dance", "Thandai & gujiya", "Holi music", "Holi mela", "Dhol & DJ", "Holi brunch", "Holi for kids", "Holi pool party", "Holi in the park", "Phoolon ki Holi"],
  "Navratri & Garba": ["Garba night", "Dandiya raas", "Navratri pass", "Traditional wear contest", "Garba classes", "Navratri fast food", "Folk music", "Dandiya for families", "Rooftop garba", "Couples garba", "Navratri pop-up", "Chaniya choli market"],
  "Ganesh Chaturthi": ["Eco-friendly Ganesh", "Clay idol making", "Visarjan walk", "Aarti evenings", "Modak making", "Pandal hopping", "Cultural programme", "Dhol-tasha", "Rangoli contest", "Community Ganpati", "Ganesh decoration workshop", "Mumbai pandal tour"],
  "Eid & Iftar": ["Iftar dinner", "Community iftar", "Eid mela", "Eid brunch", "Mehendi night", "Chaand raat", "Biryani festival", "Qawwali night", "Ramzan food walk", "Eid gifting market", "Sheer khurma tasting", "Charity iftar"],
  "Valentine's & Galentine's": ["Couples dinner", "Galentine's brunch", "Singles' night out", "Love letter workshop", "Pottery date", "Date night", "Paint & sip", "Couples dance class", "Anti-Valentine's party", "Flower arranging", "Sunset date", "Speed friending"],
  "Pride & Queer": ["Pride party", "Drag night", "Queer open mic", "Pride march", "Queer film screening", "Ballroom", "Safe space meetup", "Queer art show", "Rainbow brunch", "Allies meetup", "Support circle", "Drag brunch"],
  "Rave & Underground": ["Warehouse rave", "Techno night", "Secret location", "Afterhours", "Psytrance", "Bass music", "B2B DJ set", "Silent rave", "Sunrise set", "Underground house", "Lights & lasers", "Daytime rave", "Vinyl only"],
  "Monsoon Plans": ["Monsoon trek", "Chai & pakoda", "Rain walk", "Monsoon music", "Waterfall visit", "Rain photography", "Monsoon picnic", "Poetry in the rain", "Rainy day board games", "Monsoon drive", "Rooftop in the rain", "Mumbai rains walk"],
  "Sunset & Rooftop": ["Sunset session", "Rooftop picnic", "Golden hour", "Sundowner", "Rooftop music", "Terrace dinner", "Skyline views", "Sunset yoga", "Rooftop cinema", "Beach sunset", "Marine Drive walk", "Rooftop mixer"],
  "Murder Mystery": ["Whodunit dinner", "Detective night", "Clue-style game", "Live-action mystery", "Murder at the party", "Noir night", "Team sleuthing", "Roleplay evening", "Costume mystery", "Cold case", "Mystery brunch", "Spy night"],
  "Escape Rooms & Puzzles": ["Escape room", "Puzzle night", "Treasure hunt", "Scavenger hunt", "Riddle walk", "Jigsaw meetup", "Lock-in challenge", "City quest", "Mystery box", "Brain teasers", "Team challenge", "Cipher game"],
  "Cosplay & Anime": ["Anime screening", "Cosplay meetup", "Manga swap", "Comic con", "K-pop night", "Fan art", "J-pop night", "Anime quiz", "Cosplay contest", "Collectibles fair", "Fandom meetup", "Studio Ghibli night"],
  "Street Art & Graffiti": ["Graffiti walk", "Mural painting", "Spray-paint workshop", "Street art tour", "Live painting", "Stencil art", "Wall jam", "Artist meet", "Poster art", "Urban sketching", "Colaba art walk", "Bandra street art"],
  "Tattoo & Body Art": ["Flash day", "Henna art", "Tattoo convention", "Temporary tattoos", "Piercing day", "Mehendi workshop", "Body painting", "Tattoo artist meet", "Stick & poke", "Design your own", "Glitter bar", "Face painting"],
  "Vinyl & Record Fair": ["Vinyl swap", "Record listening", "Crate digging", "DJ vinyl set", "Retro music night", "Cassette culture", "Hi-fi listening", "Turntable workshop", "Album listening party", "Collectors meet", "Old Bollywood vinyl", "Jazz records"],
  "Photography": ["Photo walk", "Portrait shoot", "Street photography", "Film camera meet", "Night photography", "Mobile photography", "Photo exhibition", "Photo editing", "Golden hour shoot", "Polaroid party", "Darkroom", "Wedding photography talk"],
  "Wine & Beer": ["Wine tasting", "Beer tasting", "Craft beer", "Natural wine", "Cider night", "Brewery tour", "Vineyard visit", "Cheese & wine", "Cocktail class", "Mocktail workshop", "Whisky & cigars", "Sake & Soju", "Gin night"],
  "Sustainability": ["Upcycling workshop", "Clothes swap", "Zero-waste living", "Composting", "Urban gardening", "Plant swap", "Beach clean-up", "Bring-your-own-bottle", "Repair cafe", "Eco market", "Thrift haul", "Climate talk"],
  "Plant & Garden": ["Terrarium workshop", "Plant swap", "Succulent party", "Urban gardening", "Bonsai", "Flower arranging", "Seed library", "Plant market", "Garden brunch", "Herb gardening", "Kokedama", "Botanical walk"],
  "Mehfil & Culture Nights": ["Mushaira", "Dastangoi", "Qawwali night", "Ghazal evening", "Classical concert", "Sufi night", "Kathak recital", "Folk night", "Kavi sammelan", "Baithak", "Tabla jugalbandi", "Thumri evening"]
};

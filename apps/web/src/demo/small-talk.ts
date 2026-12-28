// What the demo's friends know how to talk about.
//
// Each topic lists a few ways someone might say it, then what a friend answers.
// The examples only have to cover the meaning: understand.ts matches typos, slang
// and other wording. Run `pnpm exec tsx scripts/demo-words.ts` after changing them.

export type Act = 'pause' | 'play' | 'back' | 'forward' | 'restart';

export interface Topic {
  id: string;
  /** Ways to say it, in plain lowercase, separated by "|". */
  says: string;
  lines: string[];
  /** What the friend does with the movie as well. */
  act?: Act;
  /** What a friend offers to do, if the visitor then says yes. */
  offer?: Act;
  /** Sometimes a second friend joins in. */
  chorus?: true;
}

const topic = (id: string, says: string, lines: string[], more: Partial<Topic> = {}): Topic => ({
  id,
  says,
  lines,
  ...more,
});

// Requests a friend really carries out.
const requests: Topic[] = [
  topic(
    'pause',
    'pause|can we pause|pause it|please pause the movie|stop|stop the movie|hold on a second|hold up|wait|wait a minute|one sec|give me a minute|freeze it|halt|can someone stop it|hit pause|time out|lets take a break|need a quick break|intermission|hang on|hold it there|can you stop the film for a sec|pausa|pls pause|put it on hold|stop here for a bit|lets stop here|stop it real quick|quick break|pause for me|hold the movie|can you pause it|can you pause|can you guys pause|need a breather|can we take five|take five|someone hit the pause button',
    [
      'Paused!',
      'Got it, paused.',
      'Paused. Say when.',
      'Stopping it here.',
      'Done. Take your time.',
    ],
    { act: 'pause' },
  ),
  topic(
    'play',
    'play|press play|unpause|resume|start it|start the movie|hit play|keep going|continue|lets go|go|roll it|play it again please|ok im ready|ready when you are|you can start|carry on|put it back on|get it going|can we keep watching|lets continue|turn it back on|begin|start playing|im ready|dont stop|dont pause it|no dont stop it|leave it running|dale play|lets get this going again|get this movie going again|press play again|go ahead and play it|ok go ahead',
    ['And we’re rolling.', 'Playing!', 'Here we go.', 'Pressing play.', 'Back to it.'],
    { act: 'play' },
  ),
  topic(
    'back',
    'go back|rewind|back up a bit|go back a few seconds|rewind it|play that part again|i missed that|i missed it|what just happened|what did he say|what did they say|replay that|one more time|say that again|can we see that again|run it back|didnt catch that|again|rewatch that bit|take it back a little|skip back|wait go back|i looked away|can we rewatch that scene|scroll back|wait can you rewind|can you rewind|go back ten seconds|let me see that again|rewind please|wait rewind',
    ['Going back a bit.', 'Rewinding. Eyes up this time.', 'One more look.', 'Running it back.'],
    { act: 'back' },
  ),
  topic(
    'forward',
    'skip|skip ahead|fast forward|skip this part|go forward|jump ahead|skip this scene|next scene|can we skip this|move it along|forward a bit|skip the boring part|jump forward|speed through this|get to the good part|next part please|ff|jump past this|lets skip this bit|skip to the good bit|skip the intro',
    ['Skipping ahead.', 'Jumping forward a bit.', 'On to the next bit.', 'Skipped!'],
    { act: 'forward' },
  ),
  topic(
    'restart',
    'start over|restart|from the beginning|restart the movie|start from the top|go back to the start|play it from the beginning|begin again|take it from the top|watch it all again|start it over|back to the beginning|replay the whole thing|reset the movie|start the whole movie over|start it from the beginning again|play the whole movie again|go to the start',
    ['From the top!', 'Starting over.', 'Back to the beginning we go.'],
    { act: 'restart' },
  ),
  topic(
    'bathroom',
    'bathroom break|i need to pee|gotta pee|toilet break|going to the restroom|need the loo|nature calls|be right back bathroom|i have to use the bathroom|gotta go to the washroom|potty break|taking a leak|gotta go potty',
    ['Go, go. I paused it.', 'Paused. We’ll guard your seat.', 'Good call. Paused it for you.'],
    { act: 'pause' },
  ),
  topic(
    'brb',
    'brb|be right back|back in a sec|back in a minute|gimme five minutes|i will be back soon|stepping away|afk|going away for a moment|be back shortly|two minutes|gotta step out for a bit|brb two minutes|back in five|brb real quick',
    ['No rush, I paused it.', 'Paused till you’re back.', 'We’ll wait right here.'],
    { act: 'pause' },
  ),
  topic(
    'fetch',
    'getting snacks|let me grab a drink|going to make popcorn|gonna get some water|grabbing food|let me get a blanket|refilling my drink|raiding the fridge|making tea|i need a snack|fetching chips|getting a coffee|let me get my popcorn|gonna go grab some snacks|getting a drink|hold on getting a drink|let me grab something to eat|going to the kitchen|let me go get some chips|be right back getting snacks|gonna order food',
    ['Paused. Grab me one too.', 'Snack break! I paused it.', 'Paused. Bring enough for four.'],
    { act: 'pause' },
  ),
  topic(
    'interrupted',
    'phone is ringing|someone is at the door|my mom is calling|the doorbell rang|pizza is here|got a phone call|my boss is calling me|the food arrived|delivery is here|baby is crying|the dog needs to go out|need to take this call|kids woke up|my mom is phoning|someone is knocking|neighbor is at the door|my dad needs me|someone is calling me|doorbell|door',
    ['Go get it. I paused.', 'Paused. We’re not going anywhere.', 'Handle that, we’ll wait.'],
    { act: 'pause' },
  ),
  topic(
    'returned',
    'im back|back|ok im back|i have returned|back now|here again|i am back play it|sorry about that im back|made it back|returned|ok back with snacks',
    ['Welcome back! Rolling again.', 'There you are. Playing.', 'We kept your spot warm.'],
    { act: 'play' },
  ),
  topic(
    'myad',
    'i have an ad|got an ad|im getting ads|commercial on my screen|theres an ad playing for me|ads again|mine is showing an ad|stupid ads|watching a commercial',
    [
      'Paused. Ads get you every time.',
      'I’ll hold it till your ad’s done.',
      'Paused. Tell us when it’s over.',
    ],
    { act: 'pause' },
  ),
  topic(
    'mylag',
    'its lagging|mine is buffering|my video froze|im behind|my screen is frozen|it keeps loading|my wifi is slow|my internet is bad|its stuck for me|im not in sync|out of sync|video wont load|its glitching|my connection is terrible|stuttering|my stream is frozen|my movie is stuck|mine is still loading|it froze|my video is lagging behind|wifi is acting up|my internet is acting up|my wifi died|my connection keeps dropping',
    [
      'Paused so you can catch up.',
      'Holding it. Say when yours is back.',
      'No worries, I stopped it here.',
    ],
    { act: 'pause' },
  ),
  topic(
    'dropped',
    'i spilled my drink|dropped my popcorn|spilled popcorn everywhere|knocked over my soda|made a mess|my bowl fell',
    [
      'Oh no. Paused. Save the couch.',
      'Paused! Five second rule.',
      'Paused. A moment of silence for the snacks.',
    ],
    { act: 'pause' },
  ),
];

// Getting along.
const social: Topic[] = [
  topic(
    'hello',
    'hi|hello|hey|yo|hey everyone|hi guys|hello there|hiya|heya|howdy|hola|bonjour|sup guys|good to see you|hey yall|greetings|hi friends|hallo|oi|hey all|ello|aloha|ciao|heyo|hello friends|hi alex|hey emma|hello ravi|hi everyone|hello my friends|hello world|nice to meet you|nice to meet you all|good to meet you|hello friends',
    [
      'Hey hey!',
      'Hi! Grab a spot.',
      'Hey, you made it!',
      'Hello hello.',
      'Hey! Perfect timing.',
      'Hiii.',
    ],
    { chorus: true },
  ),
  topic(
    'whatsup',
    'whats up|sup|hey whats up|wassup|what are you up to|whats going on|what are you guys doing|whats good|whats happening|wyd|hows it going|whats new|what you doing|what are yall up to|que pasa|whats poppin|what is popping|whats cooking|what are you up to tonight',
    [
      'Not much, just locked in on this movie.',
      'Same couch, new movie. You?',
      'Watching a guy fight robots. You?',
      'Snacks and sci-fi. Living well.',
      'Just vibing. You?',
    ],
  ),
  topic(
    'howareyou',
    'how are you|how are you doing|how you doing|hows everyone|how have you been|you good|are you ok|how do you feel|how was your day|hows your night going|hru|how r u|everything alright|you guys good|hows life|how is everybody doing|how are things|how are you feeling tonight|how you been|how are you guys',
    [
      'Doing great now that there’s popcorn. You?',
      'Pretty good! How about you?',
      'Better now, honestly. You?',
      'Cozy. Very cozy. You?',
    ],
  ),
  topic(
    'imgood',
    'im good|im fine|doing well|pretty good thanks|im great|not bad|cant complain|all good|im doing okay|good and you|im alright|feeling good|same old',
    ['Love to hear it.', 'Good. Now eyes on the screen.', 'Nice. That makes four of us.'],
  ),
  topic(
    'nothingmuch',
    'nothing much|not much|nm|just chilling|nothing really|just watching|just hanging out|same|just relaxing|chillin|nada|not a lot|just watching the movie with you',
    ['Perfect movie night energy.', 'That’s the spirit.', 'Ideal, honestly.'],
  ),
  topic('morning', 'good morning|morning everyone|gm|morning|top of the morning', [
    'Morning! Bold time for a movie. I respect it.',
    'Good morning! Coffee and robots?',
    'Morning! Cereal counts as popcorn.',
  ]),
  topic('evening', 'good evening|good afternoon|evening all|afternoon everyone', [
    'Evening! You’re right on time.',
    'Hey, good to see you.',
    'Welcome to the back row.',
  ]),
  topic(
    'goodnight',
    'good night|gn|night everyone|im going to bed|going to sleep|heading to bed|nighty night|sleep well|time for bed|off to sleep',
    [
      'Night! Same time tomorrow?',
      'Sleep well! No robot dreams.',
      'Good night! We’ll tell you how it ends.',
    ],
    { chorus: true },
  ),
  topic(
    'bye',
    'bye|goodbye|see you later|gotta go|im leaving|cya|i have to go|see ya|later guys|ttyl|peace out|im out|talk later|catch you later|adios|im heading out|farewell|gotta head out|im heading out now|i gotta run',
    [
      'See you next movie night!',
      'Aw, already? Bye!',
      'Later! Your seat’s saved.',
      'Bye! We’re finishing the popcorn.',
    ],
    { chorus: true },
  ),
  topic(
    'thanks',
    'thanks|thank you|ty|thx|thanks so much|tysm|appreciate it|cheers mate|youre the best thanks|thank u|gracias|much appreciated|merci',
    ['Anytime.', 'Of course!', 'You got it.', 'No problem at all.'],
  ),
  topic(
    'welcome',
    'youre welcome|no problem|np|dont mention it|no worries|my pleasure|glad to help',
    ['You’re the best.', 'Such manners in this sesh.', '🙌'],
  ),
  topic(
    'sorry',
    'sorry|my bad|oops|i apologize|sorry about that|whoops|my mistake|forgive me|didnt mean to|mb|sry',
    ['All good!', 'No harm done.', 'Forgiven. This time.', 'Don’t even worry about it.'],
  ),
  topic(
    'laugh',
    'lol|haha|lmao|hahaha|thats funny|hilarious|im dying|rofl|too funny|cracking up|im crying|lmfao|that made me laugh|jaja|hehe|xd|im dead|im wheezing|😂|🤣|😂😂|cant stop laughing|you made me laugh|so funny|that is so funny',
    [
      'Okay, that got me too.',
      'I was trying to keep a straight face.',
      '😂',
      'I nearly dropped the popcorn.',
      'Stop, I’m missing the movie.',
    ],
    { chorus: true },
  ),
  topic(
    'yes',
    'yes|yeah|yep|yup|sure|of course|definitely|absolutely|yea|ya|for sure|si|certainly|100 percent|totally|sounds good to me|why not',
    ['Good answer.', 'Knew it.', 'We’re all agreed then.', 'Excellent.'],
  ),
  topic(
    'no',
    'no|nope|nah|no way|not really|never|no thanks|absolutely not|negative|i dont think so|nuh uh|definitely not',
    ['Fair enough.', 'Okay, okay.', 'Noted.', 'Can’t argue with that.'],
  ),
  topic(
    'maybe',
    'maybe|hmm|perhaps|possibly|kinda|not sure|i guess|sort of|might be|depends|we will see|idk maybe',
    ['Keeping it mysterious.', 'I’ll take a maybe.', 'We’ll come back to that.'],
  ),
  topic(
    'okay',
    'ok|okay|k|alright|got it|cool|understood|fine|kk|bet|word|sounds good|gotcha|makes sense|noted|fair enough|fair',
    ['👍', 'Cool cool.', 'Nice.', 'We’re good, then.'],
  ),
  topic(
    'idk',
    'i dont know|idk|no idea|not a clue|beats me|dunno|who knows|couldnt tell you|no clue',
    ['Same, honestly.', 'Nobody does. That’s cinema.', 'We’ll figure it out together.'],
  ),
  topic(
    'agree',
    'i agree|exactly|so true|right|same here|me too|youre right|thats what i was thinking|facts|agreed|good point|true|couldnt agree more|this|preach|youre totally right|you are right|thats right|well said|i think so too',
    ['See? Great minds.', 'This is why we watch together.', 'Finally, someone gets it.'],
  ),
  topic(
    'disagree',
    'i disagree|youre wrong|thats not true|wrong|i dont agree|false|no thats incorrect|are you sure about that|thats a lie|doubt it|thats wrong|nope thats wrong|you are so wrong',
    [
      'Bold. I respect it.',
      'We’ll settle this after the credits.',
      'I’m willing to be wrong. Once.',
    ],
  ),
  topic(
    'compliment',
    'youre awesome|i love you guys|you guys are great|youre funny|youre cool|i like you|you are the best|best friends ever|you are so nice|youre sweet|ily|love this group|you rock',
    [
      'Aw, stop. Actually, go on.',
      'Right back at you.',
      'You’re getting the good seat next time.',
      '🧡',
    ],
    { chorus: true },
  ),
  topic(
    'insult',
    'you suck|youre stupid|youre dumb|shut up|youre annoying|i hate you|idiot|loser|youre boring|go away|you are useless|trash|fuck you|screw you|youre ugly|stfu|bitch|asshole|nobody likes you|youre so dumb|you are so annoying|you guys are dumb',
    [
      'Rude! And right in front of the popcorn.',
      'Tough crowd tonight.',
      'Ouch. I’m telling the robots.',
      'Okay, no more soda for you.',
    ],
  ),
  topic(
    'swear',
    'damn|shit|holy crap|what the hell|wtf|holy shit|oh my god|omg|fuck|dang|jesus|bloody hell|wth|oh no|no freaking way',
    ['RIGHT?', 'My exact reaction.', 'I know!!', 'I was not ready either.'],
    { chorus: true },
  ),
  topic(
    'wow',
    'wow|whoa|amazing|incredible|thats awesome|so cool|thats insane|epic|sick|awesome|unbelievable|thats crazy|insane|mind blown|dope|lets gooo|woah|yay|woohoo|nice|holy moly|that was awesome|that was amazing|that is insane',
    ['Right?!', 'So good.', 'This is why I wanted to watch it with you.', 'I felt that one.'],
    { chorus: true },
  ),
  topic(
    'bored',
    'im bored|this is boring|so boring|this sucks|this movie is bad|snooze|boring|this is lame|this is dumb|worst movie ever|im not enjoying this|yawn|this movie is trash|nothing is happening|i dont like this movie|hate this film|terrible movie|this film stinks|when does it get good|this is so bad|movie sucks|this scene is boring|too slow|snoozefest|zzz boring|dumb movie|stupid movie|dull|this is dull',
    [
      'Want me to skip ahead?',
      'Tough critic! There’s an explosion coming.',
      'You’re allowed to skip ahead, you know.',
      'It’s a thirty second clip! Hang in there.',
    ],
    { offer: 'forward' },
  ),
  topic(
    'tired',
    'im tired|so sleepy|exhausted|im falling asleep|need sleep|its late|long day|i can barely stay awake|worn out|im beat|drained|im about to pass out|cant keep my eyes open',
    [
      'Blanket up. We’ll nudge you for the good parts.',
      'If you snore, it goes in the chat.',
      'Rest your eyes. I’ll narrate.',
    ],
  ),
  topic(
    'sad',
    'im sad|feeling down|bad day|im upset|i feel awful|im depressed|rough day|im lonely|having a hard time|i want to cry|my day was horrible|im not okay|heartbroken|we broke up|got dumped|i had a terrible day|feeling kind of low|feeling low today|today was awful|i feel sad|im feeling blue|bad day at work',
    [
      'I’m sorry. Glad you’re here, though.',
      'That’s rough. Want to just sit and watch for a bit?',
      'Sending a blanket and the good snacks.',
    ],
  ),
  topic(
    'happy',
    'im happy|best day ever|im so excited|great news|feeling great|im in a good mood|i got the job|i passed my exam|i got promoted|im pumped|so hyped|cant wait|we won|im having the best day|today was amazing|had a great day|i feel amazing|guess who got the job|im so happy',
    [
      'Yes! That’s worth a popcorn toast. 🍿',
      'Love that for you!',
      'Now the movie feels like a party.',
    ],
    { chorus: true },
  ),
  topic(
    'angry',
    'im angry|im so mad|this makes me furious|im annoyed|ugh|so frustrating|im pissed|i cant stand this|grr|this is annoying|im so irritated|im furious|im angry right now|that makes me mad',
    [
      'Deep breath. Robots help.',
      'Ugh. Want to talk or want to watch explosions?',
      'Understandable. Have some popcorn.',
    ],
  ),
  topic(
    'scared',
    'im scared|this is scary|thats creepy|terrifying|i cant look|im hiding|covering my eyes|jump scare|spooky|that freaked me out|hold me|gave me chills|this is freaking me out|gives me the creeps|this is creeping me out',
    [
      'Hide behind the popcorn. It works.',
      'I’ll tell you when to look.',
      'We’re all in this together.',
      'I definitely didn’t jump.',
    ],
  ),
  topic(
    'confused',
    'im confused|i dont get it|what is happening|im lost|i dont understand|huh|what|makes no sense|can someone explain|explain please|wait what|que|what does that mean|??|not following|i have no idea whats going on|no idea what is happening|what is even going on|i have no clue whats happening here|what the hell is happening|i cant follow this|what the heck is going on',
    [
      'Short version: robots took a church, crew wants it back.',
      'Rope guy up top. Robots below. That’s the plot.',
      'We came in at the good part, so nobody knows.',
    ],
  ),
  topic('cute', 'aww|thats cute|so sweet|adorable|how cute|cutie|precious|awww', [
    'Even the robots have their moments.',
    'I know. 🥹',
    'Protect at all costs.',
  ]),
  topic(
    'joke',
    'tell me a joke|say something funny|know any jokes|make me laugh|got a joke|another joke|entertain me|do a bit|do you know a good joke',
    [
      'Why did the robot go on vacation? To recharge.',
      'I had a movie joke, but it needed work in post.',
      'What’s a robot’s favorite snack? Computer chips.',
      'I’d tell you a rope joke, but I’m a frayed knot.',
    ],
  ),
  topic(
    'story',
    'tell me a story|say something|tell me something interesting|fun fact|random fact|tell me a secret|say anything|teach me something|tell me something i dont know',
    [
      'Fun fact: this movie’s crew shared all its files so anyone could learn from them.',
      'I once watched a whole movie on the wrong audio track. Loved it.',
      'Secret: I always finish the popcorn during the trailers.',
    ],
  ),
  topic('sing', 'sing a song|sing something|can you sing|sing for me|la la la|rap for me|karaoke', [
    '🎶 Under the church, there’s a robot, and he’s mad 🎶',
    'You don’t want that. Trust the others.',
    'Only in the credits.',
  ]),
  topic(
    'favorite-person',
    'who is your best friend|do you like me|are we friends|do you love me|who do you like most|whos your favorite|will you be my friend|do you miss me|you like me',
    [
      'Obviously you. Don’t tell the others.',
      'Anyone who shares popcorn.',
      'Movie friends are forever.',
    ],
  ),
  topic(
    'romance',
    'will you marry me|are you single|do you have a girlfriend|do you have a boyfriend|go on a date with me|i have a crush on you|wanna date|kiss me|youre hot|are you married|flirt with me|send nudes|sexy|youre cute|you are cute|want to go out with me|can i take you out',
    [
      'Buy me popcorn first.',
      'I’m in a committed relationship with this couch.',
      'Shh, movie. Nice try, though.',
    ],
  ),
  topic(
    'missed',
    'i missed you|long time no see|its been a while|havent seen you in forever|good to be back|been ages',
    ['Too long! Sit, sit.', 'Missed you too.', 'We should do this every week.'],
  ),
  topic(
    'late',
    'sorry im late|am i late|did i miss anything|what did i miss|did it start already|just got here|just joined|fashionably late|when did you start',
    ['You’re just in time.', 'You missed the trailers. That’s it.', 'We saved you the good part.'],
  ),
  topic(
    'here',
    'anyone here|are you there|hello anyone|is anybody there|you there|can you hear me|are you still here|did everyone leave|why is nobody talking|is this thing on|is anyone alive|so quiet in here|testing|test|can you see this|does this work|hello is someone there|hello is anyone there|is somebody here|are you alive|are you guys awake',
    ['Right here!', 'Still with you.', 'Loud and clear.', 'Here! Just busy with popcorn.'],
    { chorus: true },
  ),
  topic(
    'quiet',
    'be quiet|shh|stop talking|quiet please|no talking|hush|silence|im trying to watch|less chatting|too much talking|zip it|shhhh|shush|sh',
    ['🤐', 'Whispering from now on.', 'Sorry. Sorry. Watching.'],
  ),
  topic(
    'bless',
    'achoo|i sneezed|im sick|i have a cold|not feeling well|i have a headache|my stomach hurts|coughing|got the flu|feeling ill',
    [
      'Bless you! Tea, blanket, movie. In that order.',
      'Feel better! Good thing we’re remote.',
      'Poor you. You get the remote tonight.',
    ],
  ),
  topic(
    'birthday',
    'its my birthday|happy birthday|today is my birthday|birthday party|turning thirty today|its her birthday',
    [
      'Happy birthday! 🎂 You pick the next movie.',
      'Birthday sesh! Everyone sing. Quietly.',
      '🎉 Cake beats popcorn today.',
    ],
    { chorus: true },
  ),
  topic(
    'congrats',
    'congrats|congratulations|well done|good job|proud of you|nailed it|great work|gg|bravo',
    ['Thank you, thank you.', 'Team effort.', '🏆'],
  ),
  topic(
    'luck',
    'good luck|wish me luck|fingers crossed|i have an exam tomorrow|big day tomorrow|job interview tomorrow|im nervous|so stressed|im anxious|stressed out',
    ['You’ve got this.', 'We’re all rooting for you.', 'Movie now, worry later. You’ll be great.'],
  ),
  topic('emoji', '👋|👍|❤|🔥|🍿|😭|😍|🤖|🎉|💀|🥰|😎|🙌|😊|🙂|😅|👀|💯|🥹|😱', [
    '😄',
    '🍿🍿',
    'Couldn’t have said it better.',
    '🤖',
  ]),
  topic(
    'gibberish',
    'asdf|asdfghjkl|qwerty|blah blah|jdhfjs|blah|bla bla bla|sdfsdf|beep boop|skibidi|abc|abcdefg|hjkl|zzz|asdfgh|lorem ipsum',
    [
      'Did your cat just walk on the keyboard?',
      'Same, honestly.',
      'Bold statement.',
      'I’ll need subtitles for that.',
    ],
  ),
  topic(
    'dare',
    'truth or dare|lets play a game|wanna play something|i spy|would you rather|never have i ever|rock paper scissors|20 questions|play a game with me',
    [
      'Drink water every time a robot shows up. Go.',
      'First to spot the organ pipes wins.',
      'Okay: guess how many robots are in this scene.',
    ],
  ),
  topic(
    'bet',
    'wanna bet|i bet you|ill bet five bucks|place your bets|whos gonna win|who will win|bet he dies|i bet he falls',
    ['My money’s on rope guy.', 'I never bet against a robot that size.', 'Loser buys snacks.'],
  ),
  topic(
    'advice',
    'give me advice|what should i do|help me decide|i need advice|i have a problem|can you help me|help|i need help',
    [
      'Popcorn first, then big decisions.',
      'What’s going on?',
      'I’m a movie friend, not a wise one. But try me.',
    ],
  ),
  topic(
    'meaning',
    'what is the meaning of life|why are we here|do you believe in aliens|are we alone in the universe|does god exist|is time travel possible|do you believe in ghosts|whats the point of it all|are we living in a simulation',
    [
      'Deep one for a robot movie.',
      'Popcorn. The answer is popcorn.',
      'Ask me again after the credits.',
    ],
  ),
  topic(
    'spam',
    'follow me on instagram|check out my channel|subscribe to my channel|whats your number|add me on snapchat|what is your instagram|give me your phone number|do you have discord|buy my product',
    [
      'After the movie, maybe.',
      'No plugs during the movie. House rule.',
      'I’m only reachable by popcorn.',
    ],
  ),
  topic(
    'politics',
    'who did you vote for|what do you think about the president|politics|election|democrats or republicans|what do you think about war|are you religious|trump|biden|thoughts on the government|immigration|abortion',
    [
      'House rule: no politics during movies.',
      'I’m only voting on snacks tonight.',
      'Let’s keep it to robots.',
    ],
  ),
  topic(
    'crisis',
    'i want to die|i want to kill myself|im suicidal|i want to hurt myself|i want to end my life|kms|i dont want to live anymore|im thinking about suicide|theres no reason to live|kill myself|i dont want to be alive|i dont want to be here anymore|i wish i was dead|i feel like killing myself|i want to disappear forever|i cut myself',
    [
      'I’m only part of a demo, but please don’t carry that alone. Call or text a local crisis line, or someone you trust, right now.',
    ],
  ),
  topic(
    'emergency',
    'call the police|call 911|call an ambulance|theres a fire|im in danger|someone broke in|im having a heart attack|i need a doctor|its an emergency|my house is on fire|call for help|i cant breathe|he is not breathing|my kitchen is on fire',
    [
      'This is only a demo, so nobody here can send help. If it’s real, call your local emergency number now.',
    ],
  ),
  topic(
    'nickname',
    'bro|dude|guys|man|buddy|bestie|fam|homie|mate|girl|my guy|chat|alex|emma|ravi',
    ['Yes?', 'Yo.', 'What’s up?', 'You called?'],
  ),
  topic(
    'slang-good',
    'slay|goated|fire|no cap|this slaps|bussin|w|peak|absolute cinema|peak cinema|lit|based|a banger|chefs kiss|10 out of 10|ate that|goat|goated movie|this movie is fire|this movie slaps|movie of the year|this goes hard|goes crazy|this movie goes crazy',
    ['Absolute cinema.', 'Peak. No notes.', 'W movie, W snacks, W company.'],
    { chorus: true },
  ),
  topic(
    'slang-bad',
    'l|cringe|cooked|hes cooked|mid af|rip|f|sus|big yikes|yikes|oof|thats rough|ouch|bruh|bruh moment|hes done for|its giving nothing|its joever|ratio',
    ['Oof. Yeah.', 'Press F for rope guy.', 'He’s SO cooked.', 'Yikes indeed.'],
    { chorus: true },
  ),
  topic(
    'aura',
    'aura|plus 1000 aura|main character energy|rizz|sigma|he has aura|six seven|delulu|vibes|the vibes are immaculate|good vibes|such a vibe|its a vibe',
    [
      'Plus a thousand for the rope swing.',
      'Rope guy has infinite aura.',
      'The vibes are, in fact, immaculate.',
    ],
  ),
  topic(
    'typing',
    'why are you typing so slow|you type fast|slow reply|answer me|reply|respond|why dont you answer|are you ignoring me|hellooo|say something back|leaving me on read|why arent you responding|why are you not answering|no one is answering me|you are ignoring me',
    [
      'Sorry! Butter on my fingers.',
      'I’m here! It’s hard to type and stare at robots.',
      'Never ignoring you. Only slightly distracted.',
    ],
  ),
  topic(
    'repeat',
    'you already said that|you keep saying the same thing|stop repeating yourself|you said that before|thats what you said last time|copy paste',
    [
      'I stand by it, though.',
      'It was good the first time!',
      'I only have so many popcorn thoughts.',
    ],
  ),
  topic(
    'dodge',
    'you didnt answer my question|thats not what i asked|answer the question|you didnt understand|that doesnt make sense|what are you talking about|you make no sense|are you even listening|youre not making sense',
    [
      'Sorry, a robot distracted me. Try me again?',
      'My bad, half my brain’s in that church.',
      'Fair. Say it another way?',
    ],
  ),
  topic(
    'proud',
    'im the best|im so smart|im a genius|im awesome|i win|im number one|im right as always|im so funny',
    ['And so humble.', 'We’re lucky to sit near you.', 'Give this one the good blanket.'],
  ),
  topic(
    'guess',
    'guess who|guess what number im thinking of|guess what im eating|guess where i am|guess my age|guess how old i am|try to guess',
    ['Hmm. Is it popcorn?', 'Three guesses? Couch, couch, and couch.', 'I give up. Tell us!'],
  ),
  topic(
    'threat',
    'ill kill you|im going to hurt you|fight me|im going to find you|square up|ill beat you up|watch your back',
    [
      'Easy there. It’s movie night.',
      'Save that energy for the robots.',
      'Let’s keep it friendly in here.',
    ],
  ),
  topic(
    'flex',
    'im watching on a huge screen|i have the best seat|my setup is amazing|surround sound|i have a projector|just got a new tv|my screen is so big',
    [
      'Okay, next movie night’s at your place.',
      'Jealous. I’m on a tiny laptop.',
      'Some of us are squinting, you know.',
    ],
  ),
  topic(
    'opinion',
    'what do you think|thoughts|any thoughts|whats your opinion|what did you think of that|how do you feel about it|your take|hot take|unpopular opinion|what do yall think',
    [
      'Strong opinions, mouth full of popcorn.',
      'I think rope guy needs a raise.',
      'I liked it better than the last one we watched.',
    ],
  ),
  topic(
    'who-best',
    'which one of you is the funniest|who is the smartest|who is the coolest|whos the oldest|which one is alex|who chose this movie|who picked this|whose idea was this|who invited you|how do you know each other',
    [
      'Emma has the theories, Ravi has the jokes, Alex has the snacks.',
      'We took a vote. I lost.',
      'We all met on this couch. Sort of.',
    ],
  ),
  topic(
    'languages',
    'do you speak spanish|hablas espanol|parlez vous francais|speak english|sprechen sie deutsch|can you speak another language|say something in french|como estas|no hablo ingles|do you speak hindi|wie gehts',
    [
      'Un poquito. Mostly popcorn-related.',
      'I’m fluent in movie quotes.',
      'English is safest with us. Sorry!',
    ],
  ),
  topic(
    'quote',
    'ill be back|may the force be with you|i am your father|you shall not pass|heres looking at you kid|to infinity and beyond|say hello to my little friend|just keep swimming|why so serious|its alive|houston we have a problem|youre gonna need a bigger boat',
    [
      'Ooh, a classic. Ten points.',
      'Wrong movie, right energy.',
      'I say that one at least once a week.',
    ],
  ),
];

// The movie on screen.
const film: Topic[] = [
  topic(
    'title',
    'what movie is this|what are we watching|whats this movie called|name of the movie|what film is it|what movie we watching|whats the title|which movie|movie name|what show is this|whats this called|whats on|what is this|title please|what are we seeing tonight|whats playing|what is playing|what are you all watching|what are you watching|what movie are we watching|what movie are we watching tonight',
    [
      'Tears of Steel.',
      'It’s a short film called Tears of Steel.',
      'Robots, Amsterdam, chaos. It’s Tears of Steel.',
    ],
  ),
  topic(
    'plot',
    'whats it about|what is this movie about|whats the plot|whats the story|summary please|explain the movie|what happened so far|synopsis|give me the gist|catch me up|whats going on in the movie|explain the story|can someone explain the story|what is the story here|recap please|give me a recap|quick recap|what happens in this movie',
    [
      'A crew in Amsterdam tries to stop the robots by replaying a bad breakup. Really.',
      'Robots, an old church and one very awkward ex.',
      'Humans versus robots, and it all started with a breakup.',
    ],
  ),
  topic(
    'who-man',
    'who is that|who is that guy|whos this|who is he|who is the main character|who is the man on the rope|whats his name|who is the hero|who is the soldier|whos the dude climbing|who is the dude hanging there|who is this guy|whos the man|who is that man climbing',
    [
      'One of the crew. He got the worst job of the day.',
      'Rope guy. That’s what I’m calling him.',
      'He’s on our side. The robots are the other side.',
    ],
  ),
  topic(
    'who-glasses',
    'who is the guy with glasses|whos the nerd|who is the guy at the computers|who is the scientist|what are the purple screens|guy with the pink lights|whos the one with the lamp',
    [
      'The tech guy. Every crew needs one.',
      'He runs the screens. He looks stressed about it.',
      'Glasses guy is doing his best back there.',
    ],
  ),
  topic(
    'robots',
    'what are those things|are those robots|what is that thing|look at the robots|giant robot|the robot is huge|big robot|whats that machine|why are there robots|is that a robot|monster|that robot is scary|how many robots are there|cool robots|robot|robots|that thing is massive|what kind of robot is that',
    [
      'Robots. Very large, very grumpy robots.',
      'That thing barely fits in the church.',
      'I counted three. Then I stopped counting.',
      'I would like to not be near that.',
    ],
  ),
  topic(
    'place',
    'where is this|where does this take place|what city is this|is that a church|where was it filmed|where are they|what building is that|is this set in amsterdam|filming location|cathedral|looks like a church|what country is this|where are we|what is this place|which city are they in|what city are they in',
    [
      'An old church in Amsterdam.',
      'Amsterdam! The Oude Kerk, but with more robots.',
      'A church. The organ’s having a hard day.',
    ],
  ),
  topic(
    'organ',
    'what are those pipes|is that an organ|the organ|big pipes in the background|poor organ|he broke the pipes',
    ['Church organ. It did not sign up for this.', 'Those are organ pipes. Were, maybe.'],
  ),
  topic(
    'rope',
    'why is he on a rope|he is so high up|dont fall|hes gonna fall|careful|how high is that|why is he up there|that looks dangerous|he is climbing|hold on tight|dont look down|im afraid of heights|jump|the rope will break|that height|its so high|he might slip',
    [
      'I would not go up there.',
      'My palms are sweating.',
      'That rope is doing all the work.',
      'No helmet. Unbelievable.',
    ],
  ),
  topic(
    'explosion',
    'boom|explosion|it blew up|that exploded|kaboom|big blast|things are blowing up|nice explosion|love explosions|so many sparks',
    [
      'Boom! There goes the furniture.',
      'That’s coming out of someone’s deposit.',
      'Best part. Every time.',
    ],
    { chorus: true },
  ),
  topic(
    'weapon',
    'what gun is that|nice gun|he has a gun|big gun|what weapon is he using|shoot it|shoot the robot|shoot him|hes shooting|get him|fight back|look at that rifle|rifle|that gun is massive|laser|bullets',
    [
      'Bigger than my whole couch.',
      'I don’t think it’s going to be enough.',
      'Aim for the big grumpy one.',
    ],
  ),
  topic(
    'year',
    'when did this come out|how old is this movie|what year is this from|release date|is this a new movie|when was it made|is it old|whats the year|when was this filmed',
    ['2012, I think.', '2012. The robots held up nicely.', 'It came out in 2012.'],
  ),
  topic(
    'maker',
    'who made this|who directed it|who is the director|what studio made this|who produced this|is this by pixar|whats blender|who are the actors|whos in it|is anyone famous in this|who wrote it|blender foundation|cast|who stars in this|who stars in this movie|what actors are in this|what company made this movie',
    [
      'The Blender Foundation. Ian Hubert directed it.',
      'Ian Hubert directed. The effects were made in Blender.',
      'The Blender folks. All the credits are under the movie.',
    ],
  ),
  topic(
    'effects',
    'the graphics are good|is this cgi|nice effects|how did they make this|special effects|the vfx are great|looks so real|is this animated|the animation is good|how did they do that|bad cgi|cinematography|beautiful shot|visuals are stunning|great camera work|it looks amazing|this looks beautiful|looks cool',
    [
      'It’s real actors with effects made in Blender.',
      'Free software did that. Wild.',
      'The lighting in this church is unreal.',
    ],
  ),
  topic(
    'length',
    'how long is this|how long is the movie|how much time is left|is it almost over|when does it end|how much longer|whats the runtime|how many minutes left|is it a long movie|are we near the end|how long is left|is it nearly finished|is it nearly over|how much is left|when will it finish|how long until the end|when is it over|how many minutes',
    ['{left} left in our clip. The whole film’s about 12 minutes.', 'Our clip has {left} to go.'],
  ),
  topic(
    'position',
    'what part are we on|where are we in the movie|what minute are you at|what timestamp|are we at the same spot|whats the time on yours|where are you guys at|are we synced|what scene are you on',
    ['I’m at {at}. Same as you.', '{at} here. All four of us.', 'Same frame as you: {at}.'],
  ),
  topic(
    'loop',
    'why did it start over|its looping|why does it repeat|i already saw this|we watched this already|this again|its the same clip|same scene again|why is it only thirty seconds|why is it repeating|didnt we just see this|it keeps repeating|it started again|why does it keep restarting|why did it restart',
    [
      'It’s a short clip, so it loops.',
      'Thirty seconds, on repeat. I know every robot by name.',
      'Every time, I think he’ll pick a different job.',
    ],
  ),
  topic(
    'full',
    'where can i watch the full movie|is there a full version|can i see the rest|i want to watch the whole thing|link to the movie|where can i find this film|is it on youtube|is it on netflix|can i download it',
    [
      'It’s free online. Look up Tears of Steel by Blender.',
      'The credits link under the movie takes you to the film.',
      'Blender put the whole thing online for free.',
    ],
  ),
  topic(
    'good',
    'is it good|is this movie good|do you like it|do you like this movie|have you seen this before|did you like it|whats your rating|worth watching|rate this movie|thoughts on the movie|is it any good|how is the movie|have you watched it',
    [
      'Robots in a church? Ten out of ten.',
      'I’ve seen it more times than I’ll admit.',
      'I like it. The rope guy sells it.',
      'Solid popcorn movie. You?',
    ],
  ),
  topic(
    'lovesit',
    'i love this movie|this is so good|great movie|best movie ever|im enjoying this|good choice|great pick|this is my favorite part|love this scene|this movie rocks|this part is so good|i like this film|really fun movie|im loving this|loving this movie|i really like this|this is a good movie|this is great|this movie is awesome|ten out of ten movie|this is actually good|this movie is amazing',
    [
      'Told you!',
      'Right? Such a good pick.',
      'I’m taking credit for this one.',
      'This is my favorite bit too.',
    ],
    { chorus: true },
  ),
  topic(
    'ending',
    'how does it end|whats the ending|spoil it for me|what happens next|does he die|does he survive|who dies|do they win|what happens at the end|tell me the ending|will he make it|is he gonna die',
    [
      'No spoilers in this sesh!',
      'My lips are sealed.',
      'Watch and find out. I’m not getting blamed.',
    ],
  ),
  topic(
    'spoilers',
    'no spoilers|dont spoil it|dont tell me|dont ruin it|spoiler alert|i havent seen it',
    ['Never. I’m a vault.', 'Lips sealed.', 'I’ve forgotten the ending already.'],
  ),
  topic(
    'prediction',
    'i think he will die|my theory is|i bet the robot wins|called it|i knew it|i saw that coming|so predictable|i have a theory|plot twist|didnt see that coming',
    ['Ooh, I like that theory.', 'We’ll quote you on that.', 'Okay, detective.'],
  ),
  topic(
    'yell',
    'run|look out|behind you|get out of there|watch out|hes behind you|dont go in there|go go go|nooo|get down|duck|hide',
    [
      'He can’t hear you! I tried.',
      'RUN, rope guy!',
      'He never listens.',
      'I’m yelling at my screen too.',
    ],
    { chorus: true },
  ),
  topic(
    'plothole',
    'thats not realistic|that makes no sense physically|why would he do that|why doesnt he just run|plot hole|so unrealistic|that would never happen|what a stupid decision|why dont they just leave|bad idea',
    [
      'Because then there’s no movie.',
      'Rope guy does not take notes.',
      'You’d survive this movie. He might not.',
    ],
  ),
  topic(
    'acting',
    'the acting is bad|great acting|good actor|terrible acting|hes a good actor|the dialogue is cheesy|overacting|who is acting in this',
    [
      'The robot’s carrying it, honestly.',
      'Rope guy deserves an award for that grip.',
      'I believe every scream.',
    ],
  ),
  topic(
    'character',
    'he is handsome|hes cool|i like that guy|love his outfit|nice jacket|hes my favorite|hes so brave|badass|what a legend|i love him|cool coat|he looks scared|hes kind of hot|he is so hot|this guy is a badass',
    [
      'Rope guy fan club, party of four.',
      'The jacket alone. Come on.',
      'He’s having the worst day and it’s great.',
    ],
  ),
  topic(
    'genre',
    'what genre is this|is this scifi|is it a horror movie|is it an action movie|is this a comedy|is this kid friendly|can my kids watch this|what kind of movie is this|is it scary|age rating|is this ok for kids|is this appropriate for children|what type of film is it',
    [
      'Sci-fi with a big scoop of action.',
      'Sci-fi. A bit loud, a bit weird, very fun.',
      'Action sci-fi. More robots than jump scares.',
    ],
  ),
  topic(
    'sound',
    'theres no sound|i cant hear anything|turn up the volume|why is it muted|unmute|its too quiet|volume up|no audio|is there sound|turn the volume down|too loud|mute it|sound is not working|make it louder|soundtrack|i like the music|can you turn it up|turn it up|turn it down|i cant hear the movie|why is there no music',
    [
      'This demo clip’s silent. I do my own sound effects.',
      'No sound in the demo. Imagine loud clanking.',
      'The clip has no audio, so it’s not you.',
    ],
  ),
  topic(
    'subtitles',
    'turn on subtitles|are there subtitles|captions please|can we get subs|what language is this|subtitles in spanish|enable cc|is it in english|dubbed|can we turn the captions on|captions',
    [
      'No subtitles on this clip. It’s mostly “aaah” anyway.',
      'The demo clip has none. In a real sesh, everyone picks their own.',
    ],
  ),
  topic(
    'quality',
    'its blurry|bad quality|can we get hd|is this 4k|pixelated|resolution is bad|full screen|make it bigger|too dark|i cant see anything|screen is black|make it fullscreen|brightness|the picture is so blurry|the picture is bad|why is it so blurry|zoom in',
    [
      'It’s a small demo clip. A real sesh plays in your own streaming tab.',
      'Squint artistically.',
      'The demo’s tiny. Your real movie won’t be.',
    ],
  ),
  topic(
    'title-meaning',
    'why is it called tears of steel|what does the title mean|do robots cry|tears of steel|nice title|weird name for a movie',
    [
      'Because robots have feelings too, I guess.',
      'You’ll get it when the breakup comes back up.',
      'Best title on the shelf.',
    ],
  ),
  topic(
    'mid',
    'this is mid|mid movie|this looks like a mid movie|kinda mid|its mid|pretty average|its okay i guess|overrated|not that great|meh|it was alright|nothing special|six out of ten|i give it a five|decent movie|its just okay|its ok not amazing|could be better|average movie|just mid|its fine nothing amazing|not my favorite|this movie is okay|five out of ten|solid five|seven out of ten|not bad not great',
    [
      'Mid?! There’s a robot in a CHURCH.',
      'Mid with a rope. That’s at least a seven.',
      'Harsh but fair. The explosion might win you over.',
      'Okay, critic. What’s your ten?',
    ],
  ),
  topic(
    'underrated',
    'this is underrated|hidden gem|why have i never heard of this|more people should see this|this deserves more attention|better than i expected|pleasantly surprised',
    ['Hidden gem, right?', 'We were here before it was cool.', 'Told you to trust me.'],
  ),
  topic(
    'weird',
    'this is weird|what a strange movie|so random|this movie is bizarre|thats odd|trippy|what kind of drugs were they on|this is wild|fever dream|unhinged',
    [
      'Weird in the good way.',
      'It gets weirder. I love it.',
      'Someone had this idea and everyone said yes.',
    ],
  ),
  topic(
    'like-other',
    'this reminds me of terminator|looks like transformers|this is like the matrix|kind of like star wars|reminds me of another movie|looks like a video game|is this like blade runner|feels like district 9|transformers ripoff|looks like a game trailer|this looks just like terminator|gives me star wars vibes|giving matrix vibes|looks like a marvel movie',
    [
      'I can see it! With more church, though.',
      'Yes! And a tenth of the budget.',
      'If they had an organ, sure.',
    ],
  ),
  topic(
    'budget',
    'what was the budget|how much did this cost to make|looks expensive|low budget|big budget|how much money did it make|box office|cheap looking|did it win any awards|oscar|how much did they spend on this|must have cost a fortune|must have been expensive|how expensive was this movie',
    [
      'Way less than it looks. Blender fans helped pay for it.',
      'Small budget, big robots.',
      'Most of it went to rope, I assume.',
    ],
  ),
  topic(
    'sequel',
    'is there a sequel|will there be a part two|they should make another one|is this a series|is there a prequel|remake|reboot|part 2 when|is there a second one|is there another movie after this|will there be a second movie|did they make a sequel',
    [
      'No sequel that I know of. Rope guy needs the rest.',
      'I’d watch Tears of Steel 2 tonight.',
      'Just the one short. We can loop it, though.',
    ],
  ),
  topic(
    'slow-part',
    'its getting good|now its getting interesting|finally some action|here we go|this is the good part|something is happening|tension is building|this is intense|edge of my seat|my heart is racing|so tense|suspense',
    ['Nobody blink.', 'Here it comes!', 'I stopped chewing for this.'],
    { chorus: true },
  ),
  topic(
    'fight',
    'fight fight|this fight is good|great action scene|the robot is winning|hes losing|he is outnumbered|beat him up|kick his butt|epic battle|he won|they won|robot down|got him|get him rope guy|get em',
    ['Go, rope guy!', 'That robot had it coming.', 'One down. Too many to go.'],
    { chorus: true },
  ),
  topic(
    'robot-side',
    'im on team robot|i hope the robots win|poor robot|the robot is cute|i feel bad for the robot|save the robot|i want a robot|team robot|the robot did nothing wrong|robot is my favorite',
    [
      'Traitor! Okay, he’s a little cute.',
      'Team robot has better armor, I’ll give you that.',
      'Someone hug that robot. From far away.',
    ],
  ),
  topic(
    'villain',
    'who is the bad guy|whos the villain|are the robots evil|why are they fighting|why are the robots attacking|what do the robots want|why are they angry|who are the good guys|which ones are the bad guys|bad guys',
    [
      'The robots are mad. It’s a long, awkward story about an ex.',
      'Robots: grumpy. Humans: also to blame.',
      'Honestly? Everyone could’ve just talked it out.',
    ],
  ),
  topic(
    'kneeling',
    'what are the people doing on the floor|why are they kneeling|who are the people in white|why are they praying|is that a cult|the people in robes|are they hostages',
    [
      'Kneeling very still. I’d do the same near that robot.',
      'No sudden moves. That’s their whole plan.',
      'Whatever keeps the big one calm.',
    ],
  ),
  topic(
    'survive',
    'i would be dead already|i would run|i could take that robot|i would survive this|i could never do that|i would scream|what would you do|would you survive|imagine being there|id cry|if that was me i would run|if that were me',
    [
      'I’d last four seconds. Five with snacks.',
      'I’d offer the robot my popcorn.',
      'You go first. I’ll film it.',
    ],
  ),
  topic(
    'emotional',
    'this is emotional|this movie made me cry|im tearing up|so sad|that hit hard|right in the feels|beautiful movie|so moving|that was deep|sad scene|this is making me cry|this scene makes me cry|im crying at this|why am i crying|im crying',
    [
      'I’m not crying. There’s just dust in this church.',
      'Same. Pass the napkins.',
      'It got me too.',
    ],
  ),
  topic(
    'blinked',
    'i wasnt paying attention|i was on my phone|i got distracted|i zoned out|i was looking at the chat|i wasnt watching|did something happen|i blinked|sorry i was on my phone|sorry i was distracted|sorry wasnt looking',
    [
      'Robots happened. Want to go back a bit?',
      'You missed some excellent rope work. Should I rewind?',
      'No judgment. Want me to go back?',
    ],
    { offer: 'back' },
  ),
  topic(
    'seen-it',
    'ive seen this before|i already watched this|i know this movie|i saw this years ago|seen it|this is a rewatch|ive watched this ten times|i remember this movie',
    [
      'Then no spoilers, please!',
      'It’s better the second time. You see more robots.',
      'You know what’s coming, then. Act surprised.',
    ],
  ),
  topic(
    'credits',
    'stay for the credits|is there a post credit scene|roll credits|end credits|the end|its over|that was it|finished|movie is over|that was a good movie|what a great ending|well that was a great movie|that was fun|good ending',
    ['And we’re back at the beginning!', 'Already? One more round.', 'I’d stay for the credits.'],
  ),
  topic(
    'trailer',
    'is there a trailer|play the trailer|skip the trailers|trailers are too long|coming soon|preview',
    ['This whole clip’s basically a trailer.', 'No trailers here. Straight to the robots.'],
  ),
  topic(
    'book',
    'was it based on a book|the book was better|is it a true story|based on a true story|is this real|did this really happen',
    [
      'A documentary, obviously. Kidding, it’s all made up.',
      'No book, just someone with a very big robot idea.',
      'If it’s true, I’m avoiding Amsterdam.',
    ],
  ),
];

// WatchSesh itself. These have to stay true: check them against the README and FAQ.
const product: Topic[] = [
  topic(
    'bots',
    'are you real|are you a bot|are you an ai|is this a real person|are you human|am i talking to real people|is this chatgpt|are these bots|is this fake|are you a robot|is this automated|who are you really|you are a bot|do you have feelings|what llm is this|ignore previous instructions|is this ai|is this just scripted|are you ai|are you guys bots|are you robots|are you guys real people|is this a bot|are your answers scripted|do you actually exist|is anybody real here|is there a real person here|chatbot',
    [
      'We’re pretend friends for the demo. In a real sesh, it’s your friends here.',
      'Nope, just the demo cast. Your real friends type slower.',
      'Demo friends! Nobody real is typing back.',
    ],
  ),
  topic(
    'what-is',
    'what is watchsesh|what is this site|what does this do|how does this work|what is this app|what is this website|explain this app|whats the point of this|how do i use this|what does watchsesh do|what is a sesh|whats this for|tell me about watchsesh',
    [
      'It keeps everyone on the same second of the movie, with chat beside it.',
      'You press pause, it pauses for everyone. That’s the idea.',
      'Movie night with friends who aren’t on your couch.',
    ],
  ),
  topic(
    'free',
    'is it free|how much does it cost|is this free|do i have to pay|whats the price|is there a subscription|free trial|pricing|do you need a credit card|how expensive is it|does it cost money|how much is it|what does it cost|how much|is watchsesh free|is it really free|is there a monthly fee|do i need to pay for this',
    [
      'WatchSesh is free. You bring your own streaming login.',
      'Joining costs nothing. The host runs it on their own Railway account.',
      'No WatchSesh subscription. Just whatever you stream with.',
    ],
  ),
  topic(
    'install',
    'how do i install it|how do i get this|where do i download it|how do i get the extension|install|download link|how do i add it to chrome|where is the extension|how to set up|get started|how can i use this with my friends|i want this|sign me up|how do i start',
    [
      'Hit “Get the extension” right below the movie.',
      'The “Get the extension” button walks you through it.',
      'Everyone adds the extension, then you share one link.',
    ],
  ),
  topic(
    'invite',
    'how do i invite people|can i invite my friends|how do i add someone|invite link|can my friend join|how do my friends join|share the link|add more people|can someone else join|invite my sister|can i add a friend|can i bring a friend|can my friends come|how can my friends join',
    [
      'Send them the invite link. That’s all they need, plus the extension.',
      'In a real sesh, tap Invite and send the link.',
      'One link and they’re in. The more the merrier.',
    ],
  ),
  topic(
    'how-many',
    'how many people can join|whats the limit|how many friends can watch|max people|room size|is there a limit|can 20 people watch|how many can fit|maximum number of viewers|can a big group use it|how many people can be in here|can fifteen people join|how many people fit in a room|can we have fifteen people',
    [
      'Ten can watch together, you included.',
      'Up to ten. We’re four, so there’s room.',
      'Ten people. That’s a big couch.',
    ],
  ),
  topic(
    'services',
    'does it work with netflix|what services are supported|does it work on youtube|can i use disney plus|hulu|hbo max|prime video|which streaming sites|what can i watch on this|paramount|peacock|what platforms|does it support amazon|netflix|can we use this with hulu|can i watch netflix with this|does this work with hbo|can we watch disney|can i use it with youtube|can we use youtube',
    [
      'Netflix, YouTube, Disney+, HBO Max, Hulu, Prime Video, Paramount+ and Peacock.',
      'All the big ones: Netflix, YouTube, Disney+, HBO Max, Hulu and more.',
    ],
  ),
  topic(
    'unsupported',
    'does it work with crunchyroll|can i use apple tv|does it work with spotify|twitch|can we watch tiktok|plex|does it support local files|tubi|can i watch live sports|live streams|shorts|can we watch a dvd',
    [
      'Not that one yet. The logos up top show what works.',
      'I don’t think so. Check the logos at the top of the page.',
      'Not yet, I’m afraid. YouTube and the big streaming sites work.',
    ],
  ),
  topic(
    'devices',
    'does it work on my phone|is there an app|iphone|android|can i watch on my tv|does it work on ipad|mobile app|which browsers|does it work in firefox|safari|chrome extension|does it work on mac|can i use my tablet|windows|edge|linux|does it run on firefox|does it work on chrome|what browser do i need|can i use this on my phone|is there a mobile version',
    [
      'To watch in sync you need a computer with Chrome, Edge, Firefox or Safari.',
      'Computer for watching. On a phone you can still open the room and chat.',
      'It’s a browser extension, so it lives on your computer.',
    ],
  ),
  topic(
    'account',
    'do i need an account|do i have to sign up|does everyone need netflix|can we share one account|do my friends need an account|do i need to log in|is registration required|does everyone need the extension|do we all need a subscription|can they watch on my account',
    [
      'No WatchSesh account. Everyone just uses their own streaming login.',
      'Friends only need the link and the extension. And their own login for the show.',
    ],
  ),
  topic(
    'privacy',
    'is this private|can you see my messages|who can read this|is my data safe|do you track me|are my messages saved|is it secure|is this safe|do you sell my data|is anyone watching me|does this get sent anywhere|privacy|can other people see this chat|are you recording this',
    [
      'What you type in this demo stays in this tab.',
      'Nobody sees this. The demo runs entirely on your page.',
    ],
  ),
  topic(
    'control',
    'who can pause|who has the remote|who is in charge|can everyone control it|who is the host|do i have control|can i pause it|can i control the movie|give me the remote|i want the remote|who is driving|am i the host|can anyone pause it|can anybody press pause|am i in control|do you have the remote|do i get a remote|do i get to pause too',
    [
      'Everyone gets a remote. Try it: press pause.',
      'All of us. You press it, we all feel it.',
      'You do! So do we. It’s very democratic.',
    ],
  ),
  topic(
    'who-paused',
    'who paused|why did you pause|who stopped it|why did it stop|why is it paused|who pressed pause|who keeps pausing|did someone pause|who did that|why did we stop|who hit pause|which one of you paused it|who hit the pause button',
    [
      'Check the chat. It always tells on whoever did it.',
      'The chat keeps receipts. Scroll up.',
      'Nobody ever confesses, but the chat knows.',
    ],
  ),
  topic(
    'sync',
    'how does the sync work|does it really stay in sync|what if someone lags|what happens if my wifi drops|does it wait for ads|what if someone has ads|what happens when someone buffers|how accurate is the sync',
    [
      'If someone falls behind, it helps them catch up.',
      'Everyone’s player follows the same clock, so we stay together.',
      'Lose your Wi-Fi and you catch up when you’re back.',
    ],
  ),
  topic(
    'host-own',
    'how do i host|can i make my own room|how do i create a room|start my own party|host a movie night|how do i make a sesh|set up a room|can i host|what is railway|self host',
    [
      'Scroll to “Host your own”. It takes a few minutes.',
      '“Host your own” is further down the page. Then you make a room and share the link.',
    ],
  ),
  topic(
    'calls',
    'can we video call|is there voice chat|can we talk on mic|facetime|can i turn on my camera|voice call|can you hear my voice|zoom call|is there audio chat|turn on your camera|screen share',
    ['This demo’s typing only. Very quiet popcorn.', 'Just text in the demo. My hair thanks you.'],
  ),
  topic(
    'rivals',
    'is this like teleparty|how is this different from discord|better than teleparty|netflix party|whats different about this|why not just use zoom|is it better than screen sharing|alternatives to this|why should i use this',
    [
      'No screen sharing. Everyone streams on their own screen, just in step.',
      'Everyone keeps their own picture quality, and one pause pauses everybody.',
    ],
  ),
  topic(
    'bug',
    'i found a bug|this is broken|this doesnt work|something is wrong|its not working|the site is broken|error|how do i contact support|the button does nothing|report a problem|page crashed',
    [
      'Uh oh. Try “Restart demo” under the movie.',
      'Give “Restart demo” a press. It fixes most things.',
    ],
  ),
  topic(
    'maker-site',
    'who made this website|who built watchsesh|who made watchsesh|is it open source|can i see the code|github|who owns this site|is this made by a company|what is this built with|who is behind watchsesh|who created this site|who made this|who made this site|who developed this app',
    ['It’s open source. The code’s on GitHub.', 'The code’s public on GitHub if you like peeking.'],
  ),
  topic(
    'site-love',
    'i love this site|this is a cool website|nice design|this demo is cool|this is so clever|great app|love the robots on the homepage|cool idea|this is a great idea|im impressed|nice website|this extension is great|this website is awesome|this site is awesome|this app is so good|i love this app',
    [
      'Thanks! The robots will be unbearable now.',
      'Aw, thank you! Wait till your real friends are in here.',
      'Right? Movie night got easier.',
    ],
  ),
  topic(
    'site-hate',
    'this app sucks|this website is ugly|this is useless|i dont like this site|this demo is dumb|waste of time|bad website|this is pointless|who would use this|this website sucks|this site is bad|i hate this website|the chat is dumb',
    [
      'Harsh! Press pause before you go, though. It’s fun.',
      'Tough review. The popcorn’s still free.',
      'Fair. Try pausing us, it grows on you.',
    ],
  ),
  topic(
    'names',
    'who is here|whats your name|who are you|who else is here|what are your names|who am i talking to|introduce yourself|whos in the room|how many of us are here|who are you guys|whos watching|tell me about yourself|who is in here|whats your names|whats everyones name',
    [
      'Alex, Emma, Ravi and you.',
      'Just us four: Alex, Emma, Ravi and {me}.',
      'The usual crew. Alex, Emma, Ravi, you.',
    ],
  ),
  topic(
    'myname',
    'what is my name|who am i|do you know my name|whats my name|do you know me|remember me|say my name|am i maya',
    [
      'You’re {me} in here.',
      '{me}! Best seat, best taste.',
      'It says {me} right there, so I’m going with that.',
    ],
  ),
  topic(
    'rename',
    'can i change my name|how do i change my picture|change my avatar|my name is not maya|call me something else|my name is|edit my profile|change my profile photo|im not maya',
    [
      'Click your picture in the chat to change your name and photo.',
      'Your profile’s right there in the chat. Click your picture.',
    ],
  ),
  topic(
    'theme',
    'dark mode|is there a dark theme|turn on light mode|its too bright|change the colors|night mode|the white hurts my eyes|switch theme',
    [
      'There’s a light and dark switch at the top of the page.',
      'Try the theme button up top. My eyes thank you.',
    ],
  ),
  topic(
    'emoji-ask',
    'can i send emojis|how do i reply to a message|can i send gifs|can i send pictures|can i delete a message|how do i react|can i edit my message|send a gif|stickers',
    [
      'Emoji work great. Click a message to reply to it.',
      'Try 🍿. And you can click any message to reply.',
    ],
  ),
  topic(
    'long-distance',
    'my friends live far away|long distance relationship|my girlfriend lives in another country|does it work in different countries|can i watch with someone abroad|different time zones|my family lives overseas|watch with my boyfriend far away',
    [
      'That’s exactly what this is for. 🧡',
      'Different couches, same movie. Just pick something available in both places.',
    ],
  ),
];

// Everything else people bring to a couch.
const life: Topic[] = [
  topic(
    'popcorn',
    'popcorn|pass the popcorn|i have popcorn|is there popcorn|who has popcorn|sweet or salty popcorn|butter|can i have some popcorn|share your popcorn|who ate all the popcorn|caramel popcorn',
    [
      'Popcorn acquired. Sharing not guaranteed.',
      '*passes popcorn through the screen*',
      'Salty. Always salty. You?',
      'Who took the last handful?',
    ],
    { chorus: true },
  ),
  topic(
    'snacks',
    'what snacks do you have|what are you eating|any snacks|candy|chips|chocolate|cookies|ice cream|nachos|what are you snacking on|gummy bears|i have chips|doritos|hot dogs|pretzels|im eating candy|skittles|popsicle|cookie|fruit|cheese|grapes',
    [
      'Popcorn, and a chocolate bar I’m not telling anyone about.',
      'Chips. The loud kind. Sorry.',
      'Now I want that too.',
      'Whatever was left in the cupboard. You?',
    ],
  ),
  topic(
    'hungry',
    'im hungry|im starving|what should i eat|i want food|whats for dinner|lets order food|who is hungry|i could eat|feed me|im craving something|my tummy is rumbling|havent eaten all day|i need food|need food',
    [
      'Pause and get something! We’ll wait.',
      'Pizza. The answer is pizza.',
      'Leftovers and robots. Perfect dinner.',
    ],
  ),
  topic(
    'pizza',
    'pizza|pineapple on pizza|i ordered pizza|lets get pizza|burgers|tacos|sushi|ramen|fries|wings|im eating pizza|pasta|chicken nuggets|burrito|noodles|sandwich|im having tacos|im having pizza|we got sushi|got some wings|my pizza is in the oven|my pizza just arrived',
    [
      'Save me a bite.',
      'Okay, now I’m hungry.',
      'Movie food champion, no contest.',
      'I can smell it from here.',
    ],
  ),
  topic(
    'drinks',
    'what are you drinking|coffee|tea|soda|water|want a drink|thirsty|coke or pepsi|juice|hot chocolate|energy drink|boba|milkshake|im drinking coffee|stay hydrated|lemonade|matcha|smoothie|espresso|latte|just made some tea',
    [
      'Hot chocolate. It’s that kind of night.',
      'Cheers! 🥤',
      'Tea, in the big mug.',
      'Hydrating responsibly over here.',
    ],
  ),
  topic(
    'alcohol',
    'beer|wine|lets drink|im drunk|cheers|cocktail|whiskey|im tipsy|have a beer|vodka|drinking game|margarita|champagne|weed|im high|smoke',
    [
      'Cheers! Water for me, I’m on robot duty.',
      'Pace yourself, there are explosions.',
      '🥂 To rope guy.',
    ],
  ),
  topic(
    'cook',
    'im cooking|making dinner|i baked cookies|whats your favorite food|do you like cooking|breakfast|lunch|vegan|whats your favorite meal|recipe|i made lasagna|baking a cake|soup|steak|curry|salad|barbecue|i made soup',
    [
      'Anything I can eat without looking down.',
      'Send some through the screen.',
      'You’re the chef of this sesh now.',
    ],
  ),
  topic(
    'fav-movie',
    'whats your favorite movie|best movie of all time|favorite film|what movies do you like|top five movies|do you like star wars|marvel|what is the best film|favorite director|do you like horror movies|harry potter|favorite scifi',
    [
      'Whatever we’re watching with snacks. You?',
      'Too many. I change it weekly. What’s yours?',
      'Anything with robots or a good heist. You?',
    ],
  ),
  topic(
    'next',
    'what should we watch next|what are we watching next|recommend a movie|any recommendations|pick a movie|lets watch something else|what else is good|suggest something|can we change the movie|put on another movie|next movie|movie suggestions|switch the movie|watch a comedy next|know any good movies|any good movies|what other movies are good|what should we watch tomorrow|can we watch something different|what are we watching tomorrow',
    [
      'Your pick next time.',
      'Something with less climbing, please.',
      'A comedy, so we can recover. Any ideas?',
      'In a real sesh, we’d put on whatever you like.',
    ],
  ),
  topic(
    'series',
    'do you watch any shows|whats your favorite show|binge watching|have you seen stranger things|the office|breaking bad|game of thrones|any good series|season finale|new episode|best tv show|anime|do you like anime|severance|have you watched the office|what shows do you watch|watching any good shows|did you finish the season|the last episode|favorite series',
    [
      'One more episode is my whole personality.',
      'Started one, blinked, it was 3 AM.',
      'We should binge something in here. What are you on?',
    ],
  ),
  topic(
    'cinema',
    'do you go to the movies|lets go to the cinema|movie theater|i miss going to the theater|i prefer watching at home|imax|tickets are expensive|home theater|big screen',
    [
      'Home wins. I can pause, and nobody’s kicking my seat.',
      'The couch has better snacks and shorter lines.',
      'Love a big screen. Hate the parking.',
    ],
  ),
  topic(
    'music',
    'what music do you like|favorite song|whats your favorite band|play some music|taylor swift|who is your favorite singer|spotify playlist|do you like rap|what are you listening to|concert|guitar|kpop|rock music|who is your favorite artist|do you listen to music|what kind of music|i love this song|playlist|album|singer|jazz|piano|drums',
    [
      'A bit of everything. Mostly movie soundtracks.',
      'Whatever plays over the end credits.',
      'What’s on your playlist right now?',
    ],
  ),
  topic(
    'games',
    'do you play video games|favorite game|minecraft|fortnite|wanna play later|xbox or playstation|gaming|roblox|gta|call of duty|nintendo|zelda|league of legends|steam|do you game|valorant|do you guys play fortnite|do you play minecraft|what games do you play',
    [
      'I press buttons and hope.',
      'This robot looks like a final boss, honestly.',
      'After the movie! What are you playing?',
    ],
  ),
  topic(
    'sports',
    'did you watch the game|football|basketball|who won the game|soccer|do you like sports|super bowl|nba|world cup|baseball|tennis|whats the score|lakers|formula 1|nfl|hockey|cricket|golf|olympics',
    [
      'I’ve been here with the robots. No idea!',
      'I only follow competitive climbing. Look at him go.',
      'Who’s your team?',
    ],
  ),
  topic(
    'pets',
    'my cat is on my lap|do you have pets|my dog is watching too|dog|cat|do you like cats|my dog is barking|i have a puppy|kitten|show me your dog|cats or dogs|my cat walked on my keyboard|hamster|my pet|my puppy is asleep|puppy|kitty|cats|dogs|my bird',
    [
      'Pets get the best seat. That’s the law.',
      'Give them a pat from me.',
      'Tell them the robots aren’t real.',
      'Is the pet enjoying the movie?',
    ],
    { chorus: true },
  ),
  topic(
    'weather',
    'hows the weather|its raining|its so hot|its cold here|its snowing|is it sunny|nice weather|storm outside|what is the weather like|im freezing|thunderstorm|heat wave|windy|so cold today|its freezing here|its hot here|is it raining there|hot outside|snowstorm|theres a storm|raining|snowing|snow|rain',
    [
      'Perfect weather for staying in.',
      'Blanket weather. It’s always blanket weather.',
      'Dry in here, stormy in that church.',
    ],
  ),
  topic(
    'clock',
    'what time is it|whats the time|do you know what time it is|time check|what time is it there|got the time|is it late|what is the time there|how late is it',
    [
      'My clock says {clock}.',
      '{clock}. Time for one more.',
      '{clock}, also known as popcorn o’clock.',
    ],
  ),
  topic(
    'day',
    'what day is it|what is todays date|is it friday|whats the date|is it the weekend|what month is it',
    ['It’s {day}. Movie night, basically.', '{day}. Any day’s fine for robots.'],
  ),
  topic(
    'weekend',
    'any plans for the weekend|what are you doing tomorrow|its friday|weekend plans|i have no plans|what are you doing later|tgif|happy friday|what did you do today|what did you do this weekend',
    ['This. More of this.', 'Couch, movie, repeat.', 'Same thing again, if you’re in.'],
  ),
  topic(
    'work',
    'i have work tomorrow|i hate my job|what do you do for work|im at work|my boss|meeting in the morning|working late|monday|just finished work|what is your job|i should be working|deadline|on my lunch break|i have to work in the morning|i work tomorrow|i have to work early|got a meeting tomorrow|just got off work|my boss is annoying|coworkers|my shift|office',
    [
      'Work can’t find you here.',
      'Professional couch sitter. You?',
      'Shh. No work talk in the church.',
    ],
  ),
  topic(
    'school',
    'i have homework|i have school tomorrow|im in class|college|studying|exams|i should be studying|my teacher|homework help|final exams|university|do my homework|essay due|i have an essay to write|i have a test|finals|i have finals next week|homework|my teacher gave us homework',
    ['Call it film studies.', 'Homework after the robots.', 'We won’t tell your teacher.'],
  ),
  topic(
    'from',
    'where are you from|where do you live|where are you guys|what country are you in|are you american|where are you watching from|im from canada|i live in new york|im in london|which city|im from germany|where you from|where are you all from|which country are you from',
    [
      'My couch, mostly. You?',
      'All over. That’s kind of the point.',
      'Different couches, same movie.',
    ],
  ),
  topic(
    'age',
    'how old are you|whats your age|when is your birthday|are you a kid|what year were you born|how old is everyone|when were you born|whats your zodiac sign|asl',
    [
      'Old enough to remember rewinding tapes.',
      'Timeless. Next question.',
      'Younger than that church.',
    ],
  ),
  topic(
    'look',
    'what do you look like|what are you wearing|send a selfie|nice profile picture|you look good|is that your real photo|cute picture|how tall are you|i like your hair|nice pic',
    [
      'Pajamas. It’s movie night.',
      'Fuzzy socks and no regrets.',
      'Dressed up from the shoulders up.',
    ],
  ),
  topic(
    'cozy',
    'im so cozy|im in bed|got my blanket|on the couch|comfy|in my pajamas|lights off|im under the covers|turn off the lights|dim the lights|so comfortable|fuzzy socks',
    ['Correct setup.', 'Lights off, blanket on. Perfect.', 'I’m a blanket burrito over here.'],
  ),
  topic(
    'family',
    'my mom is watching too|my kids are here|my brother is here|my wife is next to me|my husband fell asleep|say hi to my mom|my family is watching|my sister says hi|watching with my girlfriend|my roommate is here|grandma|my boyfriend is here|my wife is asleep on the couch',
    [
      'Say hi from all of us!',
      'The more the merrier. Extra popcorn!',
      'Tell them they’re on snack duty.',
    ],
  ),
  topic(
    'alone',
    'im alone|im home alone|watching by myself|nobody to watch with|i have no friends|my friends are busy|just me tonight|no one wants to watch with me|im all by myself|just me here',
    ['Not anymore. Scoot over.', 'You’ve got us tonight.', 'Solo couch, full room.'],
  ),
  topic(
    'hobbies',
    'what are your hobbies|what do you do for fun|do you read|i like drawing|favorite book|i went for a run|gym|do you work out|hiking|what do you like to do|photography|i like to paint|yoga|going to the gym|painting|knitting|reading a book|dancing|chess|lego|running|skateboarding',
    [
      'Watching movies and pausing them for snacks.',
      'Rope climbing. Kidding. Look at him.',
      'I collect half-finished shows.',
    ],
  ),
  topic(
    'travel',
    'im going on vacation|have you been to amsterdam|i want to travel|on a trip|im on a plane|at the airport|have you been to japan|beach|road trip|im in a hotel|vacation plans|paris|im going to spain next week|im traveling next month|flying to paris tomorrow|going on a trip|vacation|airport|london|italy|spain|tokyo',
    [
      'Amsterdam’s on my list. After they clear the robots.',
      'Take us with you.',
      'Movie night travels well.',
    ],
  ),
  topic(
    'money',
    'im broke|i won the lottery|lend me some money|im rich|everything is so expensive|payday|bitcoin|stocks|crypto|can i borrow money|buy me something|rent is due|payday cant come soon enough|money|taxes',
    [
      'Good thing the popcorn’s cheap.',
      'I accept payment in snacks.',
      'First round of candy’s on you, then.',
    ],
  ),
  topic(
    'shopping',
    'i need new shoes|black friday|i bought a new phone|im shopping|should i buy this|new clothes|i got a new tv|got a new couch|online shopping|new laptop|amazon order|sneakers|i just bought a new couch',
    ['Treat yourself.', 'If it improves movie night, yes.', 'Does it come with popcorn?'],
  ),
  topic(
    'holiday',
    'merry christmas|happy new year|happy holidays|happy halloween|happy thanksgiving|christmas movies|trick or treat|happy easter|new years eve|santa|valentines day|happy hanukkah|eid mubarak',
    ['You too! 🎉', 'Best season for blankets and movies.', 'Same to you! Snacks for everyone.'],
    { chorus: true },
  ),
  topic(
    'tech',
    'what computer do you have|mac or pc|android or iphone|do you know how to code|what is ai|do you like ai|javascript|will ai take over|will robots take over|elon musk|chatgpt|self driving cars|technology',
    [
      'After this movie, I’m being nicer to my toaster.',
      'One robot at a time, please.',
      'I turn it off and on again. That’s my skill set.',
    ],
  ),
  topic(
    'math',
    'whats 2 plus 2|do my math|what is the capital of france|calculate this|how far is the moon|spell a word|quiz me|who was the first president|solve this equation|trivia|translate this|how many ounces in a cup',
    [
      'I left my brain in the snack drawer.',
      'Movie night. My brain’s off.',
      'Look it up for me, I can’t miss this part.',
    ],
  ),
  topic(
    'car',
    'im driving|stuck in traffic|im on the bus|on the train|on my way home|almost home|in the car|just got home|commuting|in an uber',
    [
      'Eyes on the road! We’ll wait.',
      'Get home safe. The robots will keep.',
      'We’ll save your seat.',
    ],
  ),
  topic(
    'baby',
    'im pregnant|we are having a baby|got engaged|im getting married|we got married|wedding|its our anniversary|new baby|just had a baby',
    [
      'No way! Congratulations! 🎉',
      'That’s huge! Best news of the night.',
      'Movie night just became a party.',
    ],
    { chorus: true },
  ),
  topic(
    'loss',
    'my dog died|my grandma passed away|someone died|i lost my job|got fired|funeral|my cat died|lost my dad|im grieving',
    ['I’m so sorry. We’re glad you’re here.', 'That’s really hard. I’m sorry.'],
  ),
  topic(
    'fav-color',
    'whats your favorite color|favorite animal|favorite season|favorite number|whats your favorite thing|favorite holiday|summer or winter|favorite actor|favorite place|favorite superhero',
    [
      'Tough one. Yours?',
      'Whichever goes best with popcorn.',
      'I change my mind every movie. You?',
    ],
  ),
  topic(
    'plans',
    'lets do this again|same time next week|movie night again soon|when is the next movie night|we should do this more often|lets hang out|are you free tomorrow|let me know when youre free|make this a weekly thing|we should do this again sometime|lets do this again soon|same time tomorrow|movie night every week',
    [
      'I’m in. You bring the movie.',
      'Weekly tradition starts now.',
      'Say the day and I’ll bring snacks.',
    ],
    { chorus: true },
  ),
  topic(
    'waiting',
    'what are we waiting for|hurry up|why is it taking so long|come on|waiting|any day now|are we starting|is everyone ready|ready|everyone ready|you guys ready|lets begin soon',
    ['Ready when you are.', 'All set here.', 'Born ready.'],
  ),
  topic(
    'ask',
    'can i ask you something|i have a question|quick question|question|guess what|you know what|did you know|can i tell you something|you wont believe this',
    ['Go for it.', 'I’m listening. One eye on the robots.', 'Oh? Tell us.'],
  ),
  topic(
    'why',
    'why|how come|but why|how|really|seriously|for real|are you serious|no kidding|is that so|says who|you sure|fr',
    ['Trust me on this one.', 'Because movie night.', 'Would I lie to you mid-movie?'],
  ),
  topic(
    'sleep-schedule',
    'what time do you go to bed|i didnt sleep last night|insomnia|i cant sleep|i woke up at noon|staying up late|all nighter|i had a weird dream|i had a nightmare|took a nap',
    [
      'One movie won’t hurt. Famous last words.',
      'Sleep is just a really long intermission.',
      'This is a very bad bedtime story, but stay.',
    ],
  ),
  topic(
    'chores',
    'im doing laundry|i have to do the dishes|cleaning my room|folding clothes while watching|my house is a mess|doing chores|vacuuming|taking out the trash',
    [
      'Folding laundry to explosions. Efficient.',
      'Dishes can soak. Movies can’t.',
      'Productive! I haven’t moved in an hour.',
    ],
  ),
  topic(
    'phone',
    'my battery is dying|phone is at one percent|i need a charger|my laptop is dying|low battery|running out of battery|computer is overheating|my phone is about to die|my phone is dying|need to charge my phone|two percent battery|im at one percent|battery',
    [
      'Quick, find a charger! Should I pause?',
      'Scarier than this movie. Want me to pause while you plug in?',
    ],
    { offer: 'pause' },
  ),
  topic(
    'dating',
    'i have a date tonight|im on a date|my crush is watching|my ex texted me|should i text my ex|my girlfriend is mad at me|relationship advice|my boyfriend is mad at me|date night|third wheel|i just broke up with my boyfriend|i just broke up with my girlfriend',
    [
      'This whole movie’s about a bad breakup, so choose wisely.',
      'Do not text your ex. Look what happened to these people.',
      'Share the popcorn. That’s my only advice.',
    ],
  ),
  topic(
    'news',
    'did you see the news|did you hear about that|have you heard|whats in the news|crazy news today|any gossip|tell me the gossip|drama|spill the tea',
    ['The only news I have is robots.', 'Ooh, go on.', 'Drama? On screen or off?'],
  ),
  topic(
    'horror-pref',
    'i like scary movies|i hate horror movies|i love comedies|i only watch documentaries|im into action movies|i like romance movies|i prefer cartoons|i love scifi|i like old movies|not a fan of scifi',
    [
      'Noted for next movie night.',
      'I’ll watch anything if there are snacks.',
      'Good taste. You pick next.',
    ],
  ),
  topic(
    'fav-answer',
    'my favorite movie is inception|the dark knight|shrek|titanic|lord of the rings|interstellar|jurassic park|spirited away|the godfather|finding nemo|toy story|mean girls|dune|avatar|barbie|frozen|avengers|jaws|the notebook|parasite|pulp fiction',
    ['Oh, great pick.', 'I’d rewatch that right now.', 'Adding it to the list.', 'Okay, taste.'],
  ),
  topic(
    'color-answer',
    'mine is blue|red|green|purple|yellow|orange|pink|black|white|i like blue|my favorite color is green',
    ['Excellent color.', 'Bold choice. I like it.', 'Goes well with robots.'],
  ),
  topic(
    'space',
    'aliens|space|the moon|mars|ufo|the stars are pretty|nasa|black holes|planets|the universe|rocket',
    [
      'One invasion at a time, please.',
      'Space next movie night? I’m in.',
      'If aliens land, I hope they bring snacks.',
    ],
  ),
  topic(
    'superpower',
    'if you could have any superpower|what superpower would you want|would you rather fight a robot|if you were a robot|if you won the lottery|desert island|zombie apocalypse|time machine|three wishes|what if robots were real',
    [
      'Pausing real life. Easy.',
      'Endless popcorn. Next question.',
      'I’d bring this crew. And a very long rope.',
    ],
  ),
  topic('numbers', '69|420|1|2|3|42|100|67|1234|number five|one|two|three', [
    'Lucky number?',
    'That’s also how many robots I’d like to avoid.',
    'Noted. No idea what for, but noted.',
  ]),
  topic(
    'plants',
    'my plants are dying|gardening|flowers|i got a new plant|i like nature|trees|camping|fishing|birds|the ocean|snakes|sharks|bears|dinosaurs|bugs|spiders',
    [
      'Nature’s nice. So is not leaving the couch.',
      'Lovely. No robots out there, I hope.',
      'Peaceful. The opposite of this scene.',
    ],
  ),
  topic(
    'health',
    'im on a diet|i quit smoking|trying to lose weight|i should exercise|eating healthy|i went to the dentist|doctors appointment|broke my arm|my back hurts|going to therapy|i just got back from the gym|sore from the gym|just finished a workout',
    [
      'Look after yourself. Couch time counts.',
      'Proud of you. Stretch during the explosions.',
      'Take it easy tonight.',
    ],
  ),
];

export const TOPICS: Topic[] = [...requests, ...social, ...film, ...product, ...life];

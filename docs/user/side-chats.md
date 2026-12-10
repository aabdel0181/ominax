# Side chats

When a lesson raises a question, highlight the part you want to understand and choose **Ask in side chat**. The side chat opens beside the lesson with the highlight and its context. Choose **Done** when you are finished; the side chat leaves a note that the next lesson message can use. Sending a message in the lesson also finishes side chats you left open, unless one is still answering. Ask something in a finished side chat to reopen it; messages from scheduled tasks or agents wait in its queue until you do, or until you choose **Send now** on one. Side chats can nest, so follow a question as far as you need.

Side chats ignore **Settings → Chat → Open subagents and side chats in**. When you archive, unarchive or delete a lesson, its side chats follow.

Reopen the usage tour from **Settings → About**, **Help → Welcome Guide**, or the command palette.

Side chats asked under a reply headed "Lesson 2" or a short section code such as "U2:" (as a heading, or a line that is only a bold title) are grouped under that section in the side-chat map; sections can be collapsed.

You can also highlight text inside an HTML embed, or use its corner button to ask about the whole embed.

Side chats work in the web and desktop apps. The mobile app doesn't support them yet; a lesson with side chats says so instead of listing them.

## Start a lesson

Choose **New lesson** beside New thread, find **New lesson** in the command palette, or highlight a reply and choose **Create a lesson**. Answer what you want to learn, how deep to go, and why. New lesson asks whether to keep the lesson in the current project or give it its own project under the lessons folder in the T3 home. Opened from a project's chat or New-thread page, it starts on that project. T3 creates a lesson thread and starts teaching immediately; those answers become its first message. Lessons don't copy the open chat's model or access mode. New lesson starts with the model you last picked there on that server (otherwise your project's default model) and runs no higher than Auto access. Lessons and side chats never run at Ultracode, even when it is your default, so they teach in their own turn instead of waiting on background agents. A lesson made from a highlight keeps the passage and a link back to the source chat.

Lessons don't track file changes, so they show no changed files and can't restore files. Lessons and side chats leave out the MCP servers added in OminaX's settings ([MCP servers and skills](tools.md)) on every provider. On Claude, they also leave out your personal Claude Code setup (your own skills, plugins and MCP servers, and your user settings), so they teach from the project's code; the project's shared `.claude` settings and CLAUDE.md still apply. A Claude login set up through `~/.claude/settings.json` (an `apiKeyHelper` or provider `env`) doesn't reach lessons, so set it in the provider's settings in OminaX instead. On Claude, lessons can read files anywhere but can't edit files, and shell commands that change or delete files, reach the network, or run git fetch, pull, push or clone are blocked. So are searches of the whole disk (from `/`), which can keep you waiting for minutes. Running the project's own scripts isn't blocked, and a script can still write files. Lessons and side chats can't change pull requests, issues or CI: no opening, merging, commenting or rerunning. They also can't start or message other threads; course prep runs under the same limits. They can still run a web search, for example to find published solutions for a problem set.

To keep ordinary chats in a learning project with your lessons, open **Settings → Threads**, pick the project, and turn on **Learning project**. Its chats stay in the sidebar, count as lessons for the **Lessons** filter, and never auto-settle. Turn the setting off there to return the project to normal chats. If two projects share a name, pick the one on the machine that holds its chats. When the **Lessons** filter has nothing to show, its **Open Settings** button opens this switch, already set to the project the sidebar is filtered to if you picked one.

## Settings

Open **Settings → Threads → Side chats** to choose the model for new side chats, change how they explain things, and attach skills. Skills are added when a side chat starts where its provider supports them; a few providers can only see the skill name. Claude lists skills per project, so its skills show in the list once you've opened a chat in their project; you can also type a skill's name.

## What you know

OminaX keeps a per-environment map of what you know. Passing a question in a part of a lesson plan saves that part as practised; a miss after that marks it shaky; saying `mark X done` in a lesson and explaining it in your own words saves it as explained. New lesson plans skip what you've explained, check what you've practised with one question, and teach shaky topics again. Review or remove entries in Settings → Threads → What you know. Mobile does not show this map yet.

The agent grades your explanation against its own full answer and says plainly what is missing; it saves only an explanation that holds. When you start a topic that isn't on the map, it asks one quick question first to find where to begin.

Say `practice X` (or `practice what I know`) for problems on topics from your map. The agent gives hints rather than answers and retests what you missed before ending. Practice never adds to the map.

## Pictures

Lessons write the explanation first, then add a picture or an interactive demo when it helps, or when you ask ("draw it"). Something that moves is drawn as its stages side by side, since lessons don't render new animations. Pictures and demos usually follow the text within one to three minutes. When a reply ends with a card, its picture waits until you answer, so it doesn't show that card's answer first.

## Quizzes

Lessons and side chats can ask quiz cards or open-question cards. On web and desktop, an open question may also ask you to fill in blanks or give a number (the unit is shown beside the box, so type only the number); the app marks those right or wrong and number or blanks cards show a short explanation as soon as you answer, before the tutor replies. Pick an option, fill in the answer, or explain your thinking (with voice dictation on supported clients); your answer goes back to the current chat so it can respond. On mobile, quiz cards work as on the web; answer open questions in the chat. While the tutor works in a lesson or side chat, its thinking shows only as "Thinking": the server never sends it to any app, so it can't give away an open card's answer. A side chat opened while a card waits in its lesson won't say or draw that card's answer. If a lesson reply ends with nothing for you to answer, OminaX asks the tutor once for a card; that request shows in the chat as "Sent by OminaX".

## Follow a course

Paste an OCW or YouTube course link into New Lesson's "What do you want to learn?" box, or into any lesson, or attach a PDF to a lesson and ask to follow it. A lesson on a topic, with no course, writes its own lesson plan right after your first answers: units with numbered parts (Unit 1: 1.1, 1.2…), each saying what it covers. Each part starts with its number, so you can head your notes with it, and the plan shows again with your place marked (✓ for parts you've passed) each time the lesson moves on. It also stays at the top of the lesson's side panel on web and desktop, and on mobile a Lesson plan button above the composer shows it while the tutor isn't writing. Anything a part relies on that isn't in What you know, and that your first answers didn't show you know, gets its own earlier part (the maths too), and the lesson moves on only after you pass a question in each part. A lesson started before plans existed writes one the next time it asks you something, starting from its first part with a quick check of what it already covered. The outline (sections with their unit numbers) shows as soon as the course is added, the tutor suggests what you can skip and asks before skipping any units, and the lesson prepares the current and next units (plans and quizzes) in a separate prep thread, so tell it where you are ("L4 23:10, why…") and it answers from that moment of the lecture. OCW lessons include their MIT OpenCourseWare credit. Fetching YouTube captions is off by default; turn it on in Settings → Threads → Courses (it needs a recent [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) on the machine running the server), or paste the transcript from YouTube's "Show transcript" panel. Remove saved courses from the same Courses section.

Say "done with this unit" or "start the pset" and the tutor assigns that unit's own problem set one problem at a time (units without one get a short quiz instead), offers hints on request, and grades your final answer against the official solution, which stays hidden until you answer. On a wrong first try, the tutor points out the slip and asks you to fix it without giving the corrected result. Reference links come once you finish the set or ask. When a course has no official solutions, it may cite published solutions found online while grading against its own worked solution. Re-adding a course you started before this existed fetches its problem sets.

fix(approval): the signing wait instruction makes the sentence the last text of the message, then starts the background wait

The first wording said to end the message and then asked for a tool call in the same breath. The instruction now says the sentence is the last text of the message, the wait starts right after it as a background call and the turn ends without further text. The fragment the five callers rewrite and the fallback for a runner without a wake stay as they were.

AI-Assisted: true
Dispatch: stage-0 (elephant)

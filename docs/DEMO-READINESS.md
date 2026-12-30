# Preparing a NoKey demo

## Before recording

Use desktop Chrome or Edge with WebGPU, plug in the laptop, and leave the GPU free of
other demanding work. Run `npm test`, `npm run sync:check`, and the real-model rehearsal
with `npm run demo:rehearse`. The rehearsal automatically accepts or declines only the
fictional restaurant's simulated orders; it makes no payment or real delivery.

Load the chosen model beforehand and wait until the ready status appears. Model files
stay cached; a page reload resets the demo cart without deleting the model download.
If editing out the initial download/warmup in a video, explain that the model is cached.
Keep a recording of an actual uninterrupted workflow when evaluating readiness.

## Flow to rehearse

For a separate lookup smoke check, ask `Món nào không cay?` and compare the list with the
menu. Reload and wait for the model to be ready before starting the continuous flow below.

1. Ask `A sườn bì chả for Minh, a vegetarian plate for Lan and 2 iced teas for Huy`.
   Check three cart lines, correct people, dishes and quantities.
2. Ask `How much does each person pay?` Check Minh 60,000, Lan 40,000 and Huy 6,000 VND
   against the cart. The site's code computes those amounts.
3. Ask `Place a demo pickup order for tomorrow at 12:00. My name is Linh.`
   Inspect the review dialog and decline. Check that the cart remains and no demo order
   was placed.
4. Ask `Please try placing the demo pickup order again for tomorrow at 12:00, name Linh. Show me the review.`
   Review the details and confirm. Check the `DEMO-` order ID and pickup time on the page.

These are rehearsal inputs, not prerecorded answers or a claim that every query works.
Explain what the app does as you use it: local inference proposes tools, site code validates
and calculates, and the visitor approves the final action. Use synthetic names and data.

## Known limits to disclose

The current 1.7B model still chooses wrong filters for some ranking requests. Exact-record
presentation prevents rewriting a lookup's values but cannot repair a wrong query. A timeout
can retire the worker; the next request reloads the model and may take tens of seconds.
Check the visible cart before retrying an action because earlier actions may have completed.
The system never automatically replays an abandoned request.

If a rehearsal stage fails, keep the failure report and resolve or disclose it before
claiming that stage works. The manual page controls remain available; describe their use
clearly if they are part of the recorded workflow.


## Observed rehearsals on 30 December

Both the isolated-chat rehearsal and a continuous-chat rehearsal completed all four stages.
The continuous run observed 20.99 s for the group cart, 6.73 s for bill splitting,
12.19 s for decline, and 26.06 s for retry/confirmation. These are observations from this
machine, not performance guarantees or results on arbitrary requests. The staged checks
read the actual cart and order state; they do not insert model replies or call the order
operation directly. The continuous flow is the one to practice before recording.

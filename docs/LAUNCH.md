# Run a five-minute Pixel Lab session

[Open the challenge](https://imranqsl212.github.io/ReverseMaxxing/#challenge) · [Full lab](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) · [Download the source](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip)

Ask the group what happens when you raise the green channel by one. Can two different inputs give exactly the same result? Let people vote on the outcome before showing the calculation.

## Start in the browser

1. On the homepage, predict the change from 131 to 132. Try the next increase. Copy the challenge link if you want a classmate to start with the same problem. The link leaves out your answers.
2. Open Pixel Lab. Select **Sky**, set **Green** to **131** and leave red at 240 and blue at 75. Enter your prediction and select **Check**.
3. Use **Compare** to increase green to 132. Submit your next prediction, then choose **First change**. Explain why 786 became 792 and why the displayed gray stayed at 158.
4. Open the C source. Find the integer division by ten. Follow the corresponding compiler excerpt and distinguish a recorded result from a calculation in the browser.
5. Change green to 133. What is the smallest increase from the original value that changes the output? [Check your reasoning](../examples/README.md).

## Teach offline

Extract the source ZIP in advance. Open `docs/demo/index.html` directly and start at step 2. For the challenge page, open `docs/site/index.html` with its surrounding folders intact. The [silent walkthrough](site/media/walkthrough.mp4) also works offline. Share the public challenge link when a connection is available.

Try a second example with the receipt map. Which function changes the total when shipping becomes free? See the [keyboard guide](MAP.md).

## Give feedback

Tell us the first step where your prediction differed from what you saw. Use the [lesson feedback form](https://github.com/Imranqsl212/ReverseMaxxing/issues/new?template=lesson.md) and a bundled example. Leave out names, private files and student work.

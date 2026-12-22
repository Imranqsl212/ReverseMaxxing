# Local experiments

## Which library changed the printed height?

On an Apple silicon Mac, build [CreasePrint](creaseprint/README.md) and open its two libraries in Studio. Follow a single width through an import, check a masked value against the native comparison, then switch to another build. The fixed answer table includes cases where a changed threshold has no visible effect. The [Russian walkthrough](creaseprint/STUDIO_RU.md) points to the exact steps.

## Browser exercises

Extract the source ZIP and open [the HTML lab](../docs/demo/index.html) in your browser. These exercises use supplied data and never need an account.

### Can you make the next shade appear?

In **Sky**, keep red at 240 and blue at 75. Try green values 130, 131 and 132. Before changing green to 133, predict the first value that produces gray 159. Pick **Original C** to check the weights in [pixel.c](../shared/lessons/pixel.c).

<details>
<summary>Check your calculation</summary>

The weighted sum is `3 × 240 + 6 × green + 75`. The four sums are 1,575, 1,581, 1,587 and 1,593. Integer division by ten gives 157, 158, 158 and 159. For an extra challenge, start with one of the other colors. The browser distinguishes classroom calculations from stored compiler observations.

</details>

### Which function changes the bill?

Choose **Receipt map**. Set the quantity to four, then three. Find the discount step and follow the selected relationship back to [receipt.c](../port/receipt.c). Compare the explanation with the conditional in the source. The call map shows how functions are related. Execution timing remains unknown.

[Keyboard controls](../docs/MAP.md) · [Teaching evidence](../docs/PLAYGROUND.md) · [Contribute an experiment](../CONTRIBUTING.md)

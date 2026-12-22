"""Exercise the same package layout as a new application bundle."""
from pathlib import Path
import asyncio
import json
import runpy

stage = runpy.run_path(str(Path(__file__).resolve().parents[1] / "port/independent/stage.py"))["service"]


async def approve_batch(test):
    """Simulate the review button against the actual local service."""
    async def wait_for_review():
        while True:
            response = await test.client.get(test.path + "/review")
            if response.status_code != 409:
                test.assertEqual(response.status_code, 200, response.text)
                return response.json()
            test.assertIn(test.bid, test.api.guide.jobs, test.api.guide.progress)
            await asyncio.sleep(.01)
    preview = await asyncio.wait_for(wait_for_review(), 4)
    test.assertIn("question", json.loads(preview["prompt"]))
    choice = {"approval_id": preview["approval_id"], "confirm": True}
    sent = await test.client.post(test.path + "/review", json=choice)
    test.assertEqual(sent.status_code, 200, sent.text)
    return preview


async def approve_card(test, **fields):
    response = await test.client.post(test.client.base_url.copy_with(path="/api/copilot/preview"), json=dict(fields,consent=False))
    test.assertEqual(response.status_code, 200, response.text)
    review = response.json()
    test.assertEqual(review["destination"], fields["recipient"]["endpoint"])
    return dict(fields, consent=True, approval_id=review["approval_id"])

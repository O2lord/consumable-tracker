# Hand-offs: sending a collected bottle on

A bottle is issued at one place (for example GOPD) and collected wherever it turns up (Return > Used). From there it
often goes on to another location, such as the lab bench. This page records that move.

## How it works

1. **Collect.** Return > Used works at any location. The bottle gets a day code in that location's own book, and the
   bottle's current location becomes where it was collected. (Only an *unused* bottle must go back to the location that
   issued it.)
2. **Send on.** From Lab > Usage > Hand-offs > "Send a collected bottle on", from the **Send on** column of the
   Collection register (Reports > Registers), or from the **Send on** column of Lab > Worksheets > Awaiting results.
   Both columns are shown to people who can collect bottles, when a working location is
   chosen in the top bar. The holder picks the destination and may add a note. The bottle is now in transit: it shows as
   "Sent by you, not yet confirmed" at the sender and as "Waiting for you to confirm" at the destination. On the register
   and the Awaiting list the row then reads "Waiting for [location]", and "Sent to [location]" once confirmed.
3. **Confirm.** The destination presses "Confirm received". This makes the destination's own collection row, with that
   location's own day code, copying the patient details, invoices and tests. The bottle's current location moves there.
   The worksheets and the Awaiting results list at that location then work from its own book. **Exception:** a bottle
   that comes back to the location it was first sent from (an accepted "ask for it back") goes back into its original
   row with its original code, so there is no second row and the row reads "here" again (the earlier hand-off gets
   `returned_at`, migration `20261128000800_handoff_returned.sql`).
4. **Take back.** While a hand-off is still waiting, the sender can take it back. Once confirmed, it cannot be: the
   bottle is the other location's now, so the sender **asks for it back** instead (below).
5. **Asking for it back.** On the Collection register, a bottle the other location has confirmed shows **Ask for it
   back** next to "Sent to [location]". The holder sees the request under "Asked for back" (Hand-offs pop-up on the
   register, or the Hand-offs page) and answers it: **Send back** (green) sends the bottle to the asker in the same step,
   and the asker confirms it on arrival like any hand-off, getting a fresh code in their book; **Decline** keeps it. The
   asker can **Withdraw** a request before it is answered. A request cannot be made once the holder has passed the bottle
   on.
6. **Several bottles at once.** Open Hand-offs. The **Sent** tab has **Send Bottle** at the top of its table, and the
   **Returns** tab has **Create Ask** at the top of its table (asking for bottles back). Pressing either closes the
   pop-up and puts tick boxes on the Collection register (the header box ticks every fitting row on the page; only
   bottles that fit the job can be ticked: still here for Send, sent and confirmed for Ask). A bar at the bottom of
   the page has the destination (Send only), a note and the final button, plus Cancel.
   A bottle that cannot go through (moved on, already asked, and so on) is skipped and listed afterwards; the rest
   still go. The Hand-offs tabs are **Waiting to Accept**, **Sent** and **Returns**; on Waiting to Accept,
   **Confirm all** and on Returns **Send back all** do the same at the receiving end. Up to 200 bottles at a time.
7. **Colours.** On the Collection register, green means the bottle is here, amber means it has been sent on (waiting
   or confirmed). The row, its code tag and the panel in its details pop-up follow the same colours.
8. **History.** The bottle's history page (Reports > Bottle history) shows each hand-off in the same timeline as the
   stock events: "Sent on" at the sender, then "Received" at the destination (with its day code) or "Taken back", plus
   "Asked for it back" and, when it was not accepted, "Return declined" or "Request withdrawn".

## Duplicate samples

Saving a collection (Return > Used) is refused when another bottle that is still collected (not voided) already holds
the same investigation (test code and IX number) in the same specimen. The message names the first bottle and where it
is. A bottle voided as "Sample not adequate" no longer counts, so a proper re-collection goes through. The same bottle
handed on to another lab is one bottle, not a duplicate.

## Rules

- A collection row can be sent on once. A taken-back hand-off frees it to be sent again.
- A bottle cannot be sent to the location holding it.
- Both locations must be the working location of the person acting (the top bar).
- The events ledger and the unit's state are never touched. Only the unit's current location follows the bottle.
- The custody history is the `specimen_handoffs` table (migration `20261124000600_specimen_handoffs.sql`). A row made by
  confirming has no Return event of its own; `received_from_entry_id` links it to the row it came from.
- Return requests are the `handoff_return_requests` table (migration `20261128000700_handoff_return_requests.sql`): one
  open request per hand-off, never deleted.

## Not built yet

- Nothing is outstanding.

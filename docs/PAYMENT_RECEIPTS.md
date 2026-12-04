# Payment receipts

Courtly issues one receipt when Stripe confirms a card or PayNow payment for an
order. Counter sales, credits and memberships used for a booking have none.

- The receipt (`RCT-YYYYMMDD-…`) copies the merchant, buyer, item, cancellation,
  policy, amount and review hash that were accepted at checkout. PostgreSQL
  refuses any change to it. It holds no card number, CVC, client secret or raw
  Stripe data.
- It is titled **Payment receipt**, never **Tax invoice**. It shows what the club
  declared and does not decide the open seller, supplier or GST questions in
  `docs/compliance/SELLER_AGENT_GST_DECISION.md`.
- Refund amounts are read live from the order beside the fixed receipt.
- `GET /api/me/receipts/:id` answers only its owner. People read and print it at
  `/orders/<orderId>/receipt`, which is also where the receipt email leads.
- The receipt email goes through the outbox once per receipt. A payment that is
  refunded automatically gets a refund message instead.

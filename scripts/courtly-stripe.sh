#!/usr/bin/env bash
# Run the Stripe CLI against Courtly's own sandbox, and nothing else.
#
# The owner's default Stripe CLI profile belongs to a different product, so a
# bare `stripe ...` command here would act on that product's account. This
# wrapper always uses Courtly's separate config file and refuses to run unless
# the key in use really belongs to Courtly's account.
#
#   scripts/courtly-stripe.sh balance retrieve
#   scripts/courtly-stripe.sh listen --forward-to localhost:4000/api/payments/webhooks/stripe
set -euo pipefail

expected_account='acct_1UinyaE96vs7QYvC' # Courtly sandbox (test data only)
config="${COURTLY_STRIPE_CONFIG:-$HOME/.config/stripe-courtly/config.toml}"

# An exported key would silently override the profile chosen below.
unset STRIPE_API_KEY STRIPE_ACCOUNT STRIPE_PROJECT_NAME

for argument in "$@"; do
  case "$argument" in
    --live|--live=*|--api-key|--api-key=*|--config|--config=*|--project-name|--project-name=*|-p|-p?*)
      echo "courtly-stripe: '$argument' is not allowed; it could reach another account." >&2
      exit 2 ;;
  esac
done
if [ ! -f "$config" ]; then
  echo "courtly-stripe: no Courtly Stripe config at $config. See 'Hosting and external accounts' in AGENTS.md." >&2
  exit 1
fi

run() { stripe --config "$config" --project-name courtly "$@"; }

actual_account="$(run get /v1/account 2>/dev/null | sed -n 's/^ *"id": "\(acct_[A-Za-z0-9]*\)".*/\1/p' | head -n 1 || true)"
if [ "$actual_account" != "$expected_account" ]; then
  echo "courtly-stripe: expected $expected_account but the key belongs to '${actual_account:-unknown}'. Stopping." >&2
  exit 1
fi
run "$@"

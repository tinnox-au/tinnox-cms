-- 0043: paid licences (licences, the payment phase, slice P2; docs/licence-stripe-design.md
-- sections 4.1, 4.2, 4.4, 5.1 to 5.3 and 6.3, and items 4, 5, 7 to 11, 28 and 35 of its section
-- 13, approved on 18, 24 and 26 December 2026). Every earlier file is unchanged.
--
--   1. licence_offer: what TINNOX staff agreed with an organisation: a plan and screens, the price
--      of one month or one year of them, and from when.
--   2. billing_account: the organisation's customer in Stripe.
--   3. licence_grant: the closed list of reasons gains 'payment', and a licence with that reason
--      names the offer and the Stripe invoice that paid for it. No other licence does.
--   4. Row-level security and the grants.
--   5. sec.licence_grant_paid, which writes the licence of one paid invoice, and
--      sec.billing_org_by_customer, which finds the organisation of a Stripe customer.
--
-- The staff commands of scripts/lib/provision.ts write the offers and the customer. The route that
-- takes Stripe's messages (apps/api/src/routes/stripe-webhook.ts) calls the two functions.
--
-- What no longer holds of the headers of 0026 and 0029, each said below as it now is:
--   - that only the staff tool writes a licence, that its number is drawn there, that its
--     request_ref is a staff reference and that its created_by is a member of staff;
--   - that a fault in the API cannot hand out a licence;
--   - that tinnox_definer holds nothing on licence_grant.
-- What they say of tinnox_app's own rights still holds, and so does everything about a trial.
--
-- Who writes. licence_offer and billing_account: only TINNOX's offline staff tool, as
-- tinnox_migrator inside the organisation and under row-level security, as it writes licence_grant
-- (0026). licence_grant has two writers: that tool, and sec.licence_grant_paid, which the API
-- calls. tinnox_app still holds no write on any of the three tables, so privileges alone keep the
-- writers apart, and there is no guard trigger.
--
-- What a fault in the API can do. The database cannot see Stripe, so it takes the API's word that
-- an invoice is paid. A fault in the API, or someone who controls it, can therefore switch on,
-- without a payment, an offer that staff wrote for any organisation and have not withdrawn: at most
-- one licence for each invoice it names, on the offer's plan and screens, one period at a time,
-- never further ahead than the function's limit allows on that day. That is no total: one unpaid
-- period can follow another as the days pass, until staff withdraw the offer (design section 10.2,
-- DEC-50). It cannot choose a plan, a number of screens or a date, and cannot change, lengthen or
-- end any licence. From 'reference_taken' it learns whether a licence of an organisation has a
-- reference that it guessed, as the invoice's number or as its id; it still cannot read one. From the
-- table of offers it can read, of any organisation, the ids, the interval and the dates that the
-- grants below list. The price and the terms stand in the audit rows of the offers (audit_event,
-- B26.5), which it reads. It can also learn them from sec.licence_grant_paid, when it knows the
-- Stripe customer: the price by trying amounts, the plan and the screens from a call that it rolls
-- back. So the columns below keep the API's own statements narrow, and are no barrier against
-- someone who controls it. The purchase order number it can read nowhere.
--
-- Grants, each with the statement that needs it. tinnox_app:
--   licence_offer SELECT (id, org_id, interval, not_before, follows_offer_id, created_at,
--     withdrawn_at) and licence_grant SELECT (offer_id): the two reads of apps/api/src/licence.ts
--     that tell whether paying the next invoice continues or restarts the licence, and whether it
--     buys a month or a year (renewalByInvoice, packages/domain; design sections 4.1, 4.4 and
--     8.2), for the session of every role and for the licence notice job. Never amount_cents,
--     currency, plan, screens, bank_transfer, purchase_order, request_ref or created_by: no
--     statement of the API needs them.
--   billing_account SELECT (org_id): that an organisation has a customer, and nothing more of it.
--     No route asks. The migration runner judges a table's policy when tinnox_app holds a right on
--     it (packages/db/src/schema-invariants.ts), and the isolation tests read every tenant table as
--     tinnox_app itself, so this one column puts the table under those rules, as the columns above
--     do for licence_offer. The right to read any other column comes with its first reader (design
--     section 4.2).
--   stripe_invoice_id of licence_grant: none (design section 4.4).
--   sec.licence_grant_paid, sec.billing_org_by_customer
--     EXECUTE: the route that takes Stripe's messages (design section 6.3, steps 4 and 5).
-- tinnox_definer, what the two functions read and write, column by column:
--   licence_offer SELECT (id, org_id, plan, screens, interval, amount_cents, currency,
--     bank_transfer, not_before, follows_offer_id, withdrawn_at): the terms of the offer. Not
--     purchase_order, request_ref or created_by.
--   billing_account SELECT (org_id, stripe_customer_id): whose customer it is.
--   licence_grant SELECT (org_id, licence_number, starts_at, ends_at, reason, request_ref,
--     offer_id, stripe_invoice_id): whether the invoice has its licence, whether its reference is
--     taken, and where the last licence ends.
--   licence_grant INSERT, all columns but id and created_at, whose defaults need no right: the
--     licence. No UPDATE and no DELETE, so the functions can never change or end a licence.
--
-- The new sec.* functions (AGENTS.md section 1). sec.licence_grant_paid refuses to run without an
-- organisation context, takes no organisation from its caller and names the context's organisation
-- in every statement, because tinnox_definer bypasses row-level security (the register marks it
-- crossOrg false). sec.billing_org_by_customer is a read across organisations, justified as
-- sec.licence_contact_by_token_hash is (0035): a message from Stripe names a customer, not an
-- organisation, so the organisation is unknown until the customer is found. It returns the
-- organisation and nothing else.
--
-- Held by the application, not here. By the staff tool: that staff never write the reason
-- 'payment' (design section 4.4); that an offer follows only one written before it and that only
-- its withdrawn_at ever changes (section 4.1), so no chain of offers comes back to its start; that
-- an organisation's Stripe customer changes only to correct a wrong link (section 4.2); that an
-- offer is written only for an organisation with a confirmed licence contact (section 9); that its
-- not_before is the first instant of a day in Sydney; and the finer shapes of request_ref,
-- created_by and purchase_order, of which the CHECKs hold the lengths.
-- By the API: that an invoice is really paid, at the amount and in the way it says, which it reads
-- back from Stripe (section 6.3); and the audit row of a paid licence, which it writes in the same
-- transaction (section 5.2). No CHECK here reads a clock.
--
-- Locks: ACCESS EXCLUSIVE on licence_grant from its ALTER TABLE to commit. Its two new columns are
-- nullable and have no default, so no row is rewritten; the replaced check, the two new checks, the
-- foreign key and the unique index are made over its rows, a handful per organisation. The API's
-- reads of it wait milliseconds. SHARE ROW EXCLUSIVE on organization, for the foreign keys of the
-- two new tables: only the staff tools write it. An API from before 0043 keeps working: it names
-- none of this. So migrate, then start the new API.

-- ------------------------------------------------------------- 1. licence_offer

-- Twins in packages/contracts/src/licence.ts (LICENCE_PLANS, LICENCE_SCREENS_MAX,
-- LICENCE_INTERVALS) and licence-payment.ts (LICENCE_OFFER_AMOUNT_MAX_CENTS,
-- LICENCE_OFFER_CURRENCY, LICENCE_PURCHASE_ORDER_MAX). The lengths of request_ref and created_by are licence_grant's.
CREATE TABLE public.licence_offer (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES public.organization (id),
  plan             text NOT NULL,
  screens          integer NOT NULL,
  -- What one payment buys: a calendar month or a calendar year.
  interval         text NOT NULL,
  -- The price of one interval in cents, GST included.
  amount_cents     integer NOT NULL,
  currency         text NOT NULL,
  -- Whether a bank transfer may pay it. A card always may.
  bank_transfer    boolean NOT NULL,
  -- No licence of the offer starts before this. NULL: from the payment, or the end of a trial.
  not_before       timestamptz,
  -- The offer this one replaces: its licences start where that offer's licences end, or later.
  follows_offer_id uuid,
  -- The customer's own purchase order number, for the invoice. Never in an audit row.
  purchase_order   text,
  -- A withdrawn offer cannot be paid again. The licences it was paid for stand.
  withdrawn_at     timestamptz,
  -- As licence_grant's: the staff reference (the quote number), and who ran the command.
  request_ref      text NOT NULL,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  CONSTRAINT licence_offer_org_request_ref_key UNIQUE (org_id, request_ref),
  CONSTRAINT licence_offer_follows_fkey
    FOREIGN KEY (follows_offer_id, org_id) REFERENCES public.licence_offer (id, org_id),
  -- Each CHECK over a column that may be NULL is written IS TRUE, so none is ever NULL (0008).
  -- An offer that followed itself would lift the limit on paying ahead (section 5 below).
  CONSTRAINT licence_offer_follows_another
    CHECK ((follows_offer_id IS NULL OR follows_offer_id <> id) IS TRUE),
  CONSTRAINT licence_offer_plan_known CHECK (plan IN ('essential', 'professional', 'custom')),
  CONSTRAINT licence_offer_screens_range CHECK (screens BETWEEN 1 AND 10000),
  CONSTRAINT licence_offer_interval_known CHECK (interval IN ('month', 'year')),
  -- At most A$1 million.
  CONSTRAINT licence_offer_amount_range CHECK (amount_cents BETWEEN 1 AND 100000000),
  CONSTRAINT licence_offer_currency_aud CHECK (currency = 'aud'),
  CONSTRAINT licence_offer_transfer_yearly CHECK (NOT bank_transfer OR interval = 'year'),
  CONSTRAINT licence_offer_purchase_order_length
    CHECK ((purchase_order IS NULL OR char_length(purchase_order) BETWEEN 1 AND 64) IS TRUE),
  CONSTRAINT licence_offer_request_ref_length CHECK (char_length(request_ref) BETWEEN 1 AND 64),
  CONSTRAINT licence_offer_created_by_length CHECK (char_length(created_by) BETWEEN 2 AND 40)
);

-- ----------------------------------------------------------- 2. billing_account

-- One Stripe customer for an organisation, and one organisation for a Stripe customer. Twin of the
-- shape in packages/contracts/src/licence-payment.ts (StripeCustomerIdSchema).
CREATE TABLE public.billing_account (
  org_id             uuid PRIMARY KEY REFERENCES public.organization (id),
  stripe_customer_id text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_account_customer_key UNIQUE (stripe_customer_id),
  CONSTRAINT billing_account_customer_shape
    CHECK (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$' AND char_length(stripe_customer_id) <= 255)
);

-- ------------------------------------------------------------- 3. licence_grant

-- Of a paid licence, request_ref is the invoice's number, or its id when it has no number that a
-- reference can hold; created_by is 'stripe'; and the API drew the licence number. Twins in
-- packages/contracts/src/licence.ts (LICENCE_REASONS) and licence-payment.ts
-- (StripeInvoiceIdSchema).
ALTER TABLE public.licence_grant
  ADD COLUMN offer_id uuid,
  ADD COLUMN stripe_invoice_id text,
  DROP CONSTRAINT licence_grant_reason_known,
  ADD CONSTRAINT licence_grant_reason_known
    CHECK (reason IN ('contract', 'pilot', 'demo', 'hardware_included', 'staff_exception', 'trial',
                      'payment')),
  -- A paid licence names both its offer and its invoice, any other licence neither, and none names
  -- one alone.
  ADD CONSTRAINT licence_grant_payment CHECK (
    (num_nonnulls(offer_id, stripe_invoice_id) = CASE WHEN reason = 'payment' THEN 2 ELSE 0 END)
    IS TRUE
  ),
  ADD CONSTRAINT licence_grant_invoice_shape CHECK (
    (stripe_invoice_id IS NULL
     OR (stripe_invoice_id ~ '^in_[A-Za-z0-9]+$' AND char_length(stripe_invoice_id) <= 255)) IS TRUE
  ),
  -- One licence for one invoice, whatever Stripe sends twice, in every organisation.
  ADD CONSTRAINT licence_grant_invoice_key UNIQUE (stripe_invoice_id),
  ADD CONSTRAINT licence_grant_offer_fkey
    FOREIGN KEY (offer_id, org_id) REFERENCES public.licence_offer (id, org_id);
-- No index on the two foreign keys into licence_offer: no offer is ever deleted and its id never
-- changes, so nothing searches for the rows that point at one.

-- ------------------------------------------------------------- 4. RLS and grants

ALTER TABLE public.licence_offer ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.licence_offer FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.licence_offer
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

ALTER TABLE public.billing_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_account FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.billing_account
  USING (org_id = public.app_org_id()) WITH CHECK (org_id = public.app_org_id());

-- Each grant's statement is in the header. No other right on the three tables goes to anyone.
GRANT SELECT (id, org_id, interval, not_before, follows_offer_id, created_at, withdrawn_at)
  ON public.licence_offer TO tinnox_app;
GRANT SELECT (offer_id) ON public.licence_grant TO tinnox_app;
GRANT SELECT (org_id) ON public.billing_account TO tinnox_app;
GRANT SELECT (id, org_id, plan, screens, interval, amount_cents, currency, bank_transfer,
              not_before, follows_offer_id, withdrawn_at)
  ON public.licence_offer TO tinnox_definer;
GRANT SELECT (org_id, stripe_customer_id) ON public.billing_account TO tinnox_definer;
GRANT SELECT (org_id, licence_number, starts_at, ends_at, reason, request_ref, offer_id,
              stripe_invoice_id)
  ON public.licence_grant TO tinnox_definer;
GRANT INSERT (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
              created_by, offer_id, stripe_invoice_id)
  ON public.licence_grant TO tinnox_definer;

-- -------------------------------------------------------------------- 5. sec.*

SET LOCAL ROLE tinnox_definer;

-- Writes the licence that a paid Stripe invoice buys (design sections 5.2 and 5.3), in the caller's
-- organisation. The arguments are what the API read back from Stripe: the offer id in the invoice's
-- metadata (NULL when it holds none that can be one), the customer, the invoice's id, the reference
-- the licence gets (the invoice's number, or its id when it has none that a reference can hold),
-- its total less its credit notes, its currency, and how it was paid; and a licence number the API
-- drew. One row comes back. outcome is
--   'written': the licence in the other columns was written;
--   'already': this invoice has its licence, licence_number, void or not; nothing was written;
--   'refused': nothing was written, and refusal says why (LICENCE_PAYMENT_REFUSALS in
--     packages/contracts/src/licence-payment.ts);
--   'number_taken': another licence has this number; nothing was written, and the API draws again.
--
-- One payment of an organisation at a time, to commit: two that came together would each miss the
-- other's licence and both start on the same day. The staff commands that write a licence,
-- an offer or the Stripe customer take the same lock (item 35), so neither side reads what the
-- other is about to change.
-- What the last holder committed is seen because every statement after the lock takes a fresh
-- snapshot, which only a VOLATILE function at READ COMMITTED does, so any other isolation level is
-- refused.
--
-- 'already' comes before every refusal, so a message sent again is never reported as a refusal
-- because the offer was withdrawn after its licence was written. An offer of another organisation
-- gets the answer of one that does not exist.
--
-- The period, twin of paidPeriodOf in packages/domain/src/licence-payment.ts. The offer's earliest
-- instant is the latest of now; its not_before or, without one, the end of a trial that runs now;
-- and the end of the offer it follows. The licence starts then, or where the offer's own last
-- licence ends when that is later, and ends one month or year after the first Sydney midnight at or
-- after its start. The limit, which keeps payments from piling up: it may not end later than the
-- Sydney day of that earliest instant moved on by a lead of 7 or 60 days and then by one month or
-- year. The lead is added first, in a step of its own: PostgreSQL adds the months of a single
-- interval before its days.
CREATE FUNCTION sec.licence_grant_paid(
  p_offer_id uuid, p_customer_id text, p_invoice_id text, p_request_ref text,
  p_amount_cents bigint, p_currency text, p_method text, p_licence_number text)
  RETURNS TABLE (outcome text, refusal text, licence_number text, plan text, screens integer,
                 starts_at timestamptz, ends_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  c_zone CONSTANT text := 'Australia/Sydney';
  v_org uuid := public.app_org_id();
  v_now timestamptz;
  v_offer record;
  v_trial_end timestamptz;
  v_followed_end timestamptz;
  v_own_end timestamptz;
  v_earliest timestamptz;
  v_starts timestamptz;
  v_midnight timestamp;
  v_ends timestamptz;
  v_one interval;
  v_lead interval;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'licence_grant_paid requires an organisation context'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF num_nulls(p_customer_id, p_invoice_id, p_request_ref, p_amount_cents, p_currency, p_method,
               p_licence_number) > 0 OR p_method NOT IN ('card', 'bank_transfer') THEN
    RAISE EXCEPTION 'invalid payment' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'licence_grant_paid runs at READ COMMITTED'
      USING ERRCODE = 'invalid_transaction_state';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('tinnox.licence_payment:' || v_org::text, 0));
  -- After the lock, and not now(), the start of the transaction, which lies before the wait. To the
  -- millisecond, as the staff tool writes it.
  v_now := date_trunc('milliseconds', clock_timestamp());

  SELECT g.licence_number INTO licence_number FROM public.licence_grant g
  WHERE g.org_id = v_org AND g.stripe_invoice_id = p_invoice_id;
  IF FOUND THEN
    outcome := 'already';
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT o.id, o.plan, o.screens, o.interval, o.amount_cents, o.currency, o.bank_transfer,
         o.not_before, o.follows_offer_id, o.withdrawn_at
  INTO v_offer FROM public.licence_offer o
  WHERE o.id = p_offer_id AND o.org_id = v_org;

  -- Staff who granted a licence by hand for this invoice may have used its number or its id. Void
  -- or not: staff look.
  IF EXISTS (SELECT 1 FROM public.licence_grant g
             WHERE g.org_id = v_org AND g.request_ref IN (p_request_ref, p_invoice_id)) THEN
    refusal := 'reference_taken';
  ELSIF NOT EXISTS (SELECT 1 FROM public.billing_account b
                    WHERE b.org_id = v_org AND b.stripe_customer_id = p_customer_id) THEN
    refusal := 'customer_mismatch';
  ELSIF v_offer.id IS NULL THEN
    refusal := 'offer_unknown';
  ELSIF v_offer.withdrawn_at IS NOT NULL THEN
    refusal := 'offer_withdrawn';
  ELSIF p_currency <> v_offer.currency OR p_amount_cents <> v_offer.amount_cents THEN
    refusal := 'amount_mismatch';
  ELSIF p_method = 'bank_transfer' AND NOT v_offer.bank_transfer THEN
    refusal := 'method_not_allowed';
  ELSE
    v_one := CASE v_offer.interval
      WHEN 'month' THEN interval '1 month' WHEN 'year' THEN interval '1 year' END;
    v_lead := CASE v_offer.interval
      WHEN 'month' THEN interval '7 days' WHEN 'year' THEN interval '60 days' END;
    -- A void licence is no licence. max() and greatest() pass over what is not there.
    SELECT max(g.ends_at) FILTER (WHERE g.reason = 'trial'
                                    AND g.starts_at <= v_now AND g.ends_at > v_now),
           max(g.ends_at) FILTER (WHERE g.offer_id = v_offer.follows_offer_id),
           max(g.ends_at) FILTER (WHERE g.offer_id = v_offer.id)
    INTO v_trial_end, v_followed_end, v_own_end
    FROM public.licence_grant g
    WHERE g.org_id = v_org AND g.ends_at > g.starts_at;
    v_earliest := greatest(v_now, coalesce(v_offer.not_before, v_trial_end), v_followed_end);
    v_starts := greatest(v_earliest, v_own_end);
    v_midnight := date_trunc('day', v_starts AT TIME ZONE c_zone);
    IF v_midnight < v_starts AT TIME ZONE c_zone THEN
      v_midnight := v_midnight + interval '1 day';
    END IF;
    v_ends := (v_midnight + v_one) AT TIME ZONE c_zone;
    IF v_ends > ((date_trunc('day', v_earliest AT TIME ZONE c_zone) + v_lead) + v_one)
                AT TIME ZONE c_zone THEN
      refusal := 'too_far_ahead';
    END IF;
  END IF;
  IF refusal IS NOT NULL THEN
    outcome := 'refused';
    RETURN NEXT;
    RETURN;
  END IF;

  -- The clause names the number's key, so any other conflict is an error: an invoice that already
  -- has a licence in another organisation is never written a second time, and never named here.
  INSERT INTO public.licence_grant
    (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by,
     offer_id, stripe_invoice_id)
  VALUES (v_org, p_licence_number, v_offer.plan, v_offer.screens, v_starts, v_ends, 'payment',
          p_request_ref, 'stripe', v_offer.id, p_invoice_id)
  ON CONFLICT ON CONSTRAINT licence_grant_number_key DO NOTHING;
  IF NOT FOUND THEN
    outcome := 'number_taken';
    RETURN NEXT;
    RETURN;
  END IF;
  outcome := 'written';
  licence_number := p_licence_number;
  plan := v_offer.plan;
  screens := v_offer.screens;
  starts_at := v_starts;
  ends_at := v_ends;
  RETURN NEXT;
END $$;

REVOKE ALL ON FUNCTION sec.licence_grant_paid(uuid, text, text, text, bigint, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.licence_grant_paid(uuid, text, text, text, bigint, text, text, text)
  TO tinnox_app;

-- The organisation whose Stripe customer this is. The key is unique, so one row or none.
CREATE FUNCTION sec.billing_org_by_customer(p_customer_id text)
  RETURNS TABLE (org_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT b.org_id FROM public.billing_account b WHERE b.stripe_customer_id = p_customer_id
$$;

REVOKE ALL ON FUNCTION sec.billing_org_by_customer(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec.billing_org_by_customer(text) TO tinnox_app;

RESET ROLE;

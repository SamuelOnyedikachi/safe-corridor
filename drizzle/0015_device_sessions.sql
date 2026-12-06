-- Device sessions for the account switcher, plus unique normalised
-- username / email / phone login identifiers (E.164 phones, lower-case emails).
-- Additive tables first. Identifier changes abort with a clear error if
-- duplicates exist; run `npm run login:duplicates` to list them.

CREATE TABLE IF NOT EXISTS "device_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "token_hash" text NOT NULL,
  "active_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "expires_at" timestamp with time zone NOT NULL,
  "ip_hash" text,
  "ua_hash" text,
  "revoked_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "device_sessions_token" ON "device_sessions" ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_sessions_active" ON "device_sessions" ("active_user_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "device_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "device_id" uuid NOT NULL REFERENCES "device_sessions"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "session_id" text REFERENCES "sessions"("id") ON DELETE SET NULL,
  "added_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_active_at" timestamp with time zone NOT NULL DEFAULT now(),
  "signed_out_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_accounts_device" ON "device_accounts" ("device_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_accounts_user" ON "device_accounts" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "device_accounts_live" ON "device_accounts" ("device_id", "user_id") WHERE "signed_out_at" IS NULL;--> statement-breakpoint

-- Normalise and enforce unique login identifiers. Detect conflicts first, then write.
DO $$
DECLARE
  email_dups int;
  phone_dups int;
  user_dups int;
  bad_phones int;
 
BEGIN
  SELECT count(*) INTO email_dups FROM (
    SELECT 1 FROM "users" WHERE "email" IS NOT NULL AND btrim("email") <> ''
    GROUP BY lower(btrim("email")) HAVING count(*) > 1
  ) s;
  SELECT count(*) INTO user_dups FROM (
    SELECT 1 FROM "users" GROUP BY lower("username") HAVING count(*) > 1
  ) s;

  -- Count phone clashes and unparseable values using the same E.164 rules, without writing yet.
  SELECT count(*) INTO phone_dups FROM (
    SELECT 1 FROM (
      SELECT CASE
        WHEN regexp_replace(regexp_replace(regexp_replace(coalesce("phone",''), '[^0-9+]', '', 'g'), '^\+', ''), '^00', '') ~ '^0[789][01][0-9]{8}$'
          THEN '+234' || substr(regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', ''), 2)
        WHEN regexp_replace(regexp_replace(regexp_replace(coalesce("phone",''), '[^0-9+]', '', 'g'), '^\+', ''), '^00', '') ~ '^[789][01][0-9]{8}$'
          THEN '+234' || regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', '')
        WHEN regexp_replace(regexp_replace(regexp_replace(coalesce("phone",''), '[^0-9+]', '', 'g'), '^\+', ''), '^00', '') ~ '^234[789][01][0-9]{8}$'
          THEN '+' || regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', '')
        ELSE NULL
      END AS e164
      FROM "users" WHERE "phone" IS NOT NULL AND btrim("phone") <> ''
    ) n WHERE e164 IS NOT NULL
    GROUP BY e164 HAVING count(*) > 1
  ) s;
  SELECT count(*) INTO bad_phones FROM "users"
   WHERE "phone" IS NOT NULL AND btrim("phone") <> ''
     AND regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', '')
         !~ '^(0[789][01][0-9]{8}|[789][01][0-9]{8}|234[789][01][0-9]{8})$';

  IF email_dups > 0 OR phone_dups > 0 OR user_dups > 0 OR bad_phones > 0 THEN
    RAISE EXCEPTION '0015 aborted: login identifiers are not unique after normalisation. Found: % duplicate email(s), % duplicate phone(s), % case-only username clash(es), % phone(s) that could not be normalised. Run: npm run login:duplicates  — fix the rows, then run npm run db:migrate again.',
      email_dups, phone_dups, user_dups, bad_phones;
  END IF;

  UPDATE "users"
     SET "email" = lower(btrim("email"))
   WHERE "email" IS NOT NULL
     AND "email" IS DISTINCT FROM lower(btrim("email"));

  UPDATE "users"
     SET "username" = lower("username")
   WHERE "username" IS DISTINCT FROM lower("username");

  UPDATE "users"
     SET "phone" = '+' ||
       CASE
         WHEN regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', '') ~ '^0[789][01][0-9]{8}$'
           THEN '234' || substr(regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', ''), 2)
         WHEN regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', '') ~ '^[789][01][0-9]{8}$'
           THEN '234' || regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', '')
         ELSE regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', '')
       END
   WHERE "phone" IS NOT NULL
     AND btrim("phone") <> ''
     AND regexp_replace(regexp_replace(regexp_replace("phone", '[^0-9+]', '', 'g'), '^\+', ''), '^00', '')
         ~ '^(0[789][01][0-9]{8}|[789][01][0-9]{8}|234[789][01][0-9]{8})$';
END $$;--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "users_phone_unique" ON "users" ("phone") WHERE "phone" IS NOT NULL;

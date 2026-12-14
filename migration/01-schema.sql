-- Effective Simulou Passou schema, captured 2026-12-14. No customer data or secrets.

begin;

set local check_function_bodies=false;

create schema if not exists simulou_passou_private;

revoke all on schema simulou_passou_private from public,anon,authenticated;

grant usage on schema simulou_passou_private to service_role;

create table simulou_passou_private."administrators" (
  "user_id" uuid not null,
  "created_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."asaas_offers" (
  "provider_mode" text not null,
  "offer" text not null,
  "link_id" text not null,
  "amount" integer not null
);

create table simulou_passou_private."catalog" (
  "id" boolean default true not null,
  "revision" bigint default 1 not null,
  "body" jsonb default '{"quizzes": [], "materials": [], "questions": [], "preparations": []}'::jsonb not null,
  "updated_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."catalog_backups" (
  "backup_label" text not null,
  "revision" bigint not null,
  "body" jsonb not null,
  "source_updated_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."entitlements" (
  "user_id" uuid not null,
  "active" boolean default false not null,
  "source" text not null,
  "payment_id" text,
  "updated_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."mail_limits" (
  "scope" text not null,
  "started_at" timestamp with time zone not null,
  "hits" integer not null
);

create table simulou_passou_private."members" (
  "user_id" uuid not null,
  "revision" bigint default 1 not null,
  "body" jsonb not null,
  "updated_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."orders" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid,
  "amount" integer default 3990 not null,
  "status" text default 'pending'::text not null,
  "payment_id" text,
  "invoice_url" text,
  "provider_state" text,
  "lease_until" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "prep_id" text,
  "provider_mode" text,
  "offer" text default 'legacy'::text not null,
  "guest_key" text,
  "buyer_email" text,
  "buyer_name" text,
  "buyer_phone" text,
  "checkout_method" text,
  "annual_access" boolean default true not null,
  "access_expires_at" timestamp with time zone,
  "refunded_at" timestamp with time zone,
  "access_months" integer default 6 not null
);

create table simulou_passou_private."payment_events" (
  "event_id" text not null,
  "order_id" uuid not null,
  "status" text not null,
  "created_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."product_identities" (
  "email" text not null,
  "auth_user_id" uuid default gen_random_uuid() not null,
  "auth_email" text default ((('sp-'::text || replace((gen_random_uuid())::text, '-'::text, ''::text)) || "left"(replace((gen_random_uuid())::text, '-'::text, ''::text), 24)) || '@simulou-passou.invalid'::text) not null,
  "member_user_id" uuid not null,
  "created_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."purchase_accounts" (
  "email" text not null,
  "user_id" uuid default gen_random_uuid() not null,
  "first_order" uuid not null,
  "initial_hash" text,
  "created_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."purchase_mail" (
  "order_id" uuid not null,
  "queued_at" timestamp with time zone default now() not null,
  "next_at" timestamp with time zone default now() not null,
  "sent_at" timestamp with time zone,
  "claim_token" uuid,
  "attempts" integer default 0 not null,
  "last_error" text,
  "template_version" integer default 2 not null,
  "confirmation_id" text,
  "access_id" text,
  "confirmation_status" text,
  "access_status" text,
  "message_id" text,
  "message_status" text,
  "content_cipher" text,
  "message_generation" integer default 1 not null
);

create table simulou_passou_private."refund_requests" (
  "order_id" uuid not null,
  "requested_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."settings" (
  "id" boolean default true not null,
  "checkout_enabled" boolean default false not null,
  "webhook_hash" text,
  "updated_at" timestamp with time zone default now() not null
);

create table simulou_passou_private."student_feedback" (
  "id" uuid default gen_random_uuid() not null,
  "user_id" uuid not null,
  "message" text not null,
  "created_at" timestamp with time zone default now() not null
);

alter table simulou_passou_private."administrators" add constraint "administrators_pkey" PRIMARY KEY (user_id);

alter table simulou_passou_private."asaas_offers" add constraint "asaas_offers_check" CHECK (offer = 'module'::text AND amount = 3990 OR offer = 'all'::text AND amount = 6990);

alter table simulou_passou_private."asaas_offers" add constraint "asaas_offers_link_id_check" CHECK (link_id ~ '^[a-zA-Z0-9_-]{5,100}$'::text);

alter table simulou_passou_private."asaas_offers" add constraint "asaas_offers_offer_check" CHECK (offer = ANY (ARRAY['module'::text, 'all'::text]));

alter table simulou_passou_private."asaas_offers" add constraint "asaas_offers_pkey" PRIMARY KEY (provider_mode, offer);

alter table simulou_passou_private."asaas_offers" add constraint "asaas_offers_provider_mode_check" CHECK (provider_mode = ANY (ARRAY['production'::text, 'sandbox'::text]));

alter table simulou_passou_private."asaas_offers" add constraint "asaas_offers_provider_mode_link_id_key" UNIQUE (provider_mode, link_id);

alter table simulou_passou_private."catalog" add constraint "catalog_id_check" CHECK (id);

alter table simulou_passou_private."catalog" add constraint "catalog_pkey" PRIMARY KEY (id);

alter table simulou_passou_private."catalog_backups" add constraint "catalog_backups_pkey" PRIMARY KEY (backup_label);

alter table simulou_passou_private."entitlements" add constraint "entitlements_pkey" PRIMARY KEY (user_id);

alter table simulou_passou_private."entitlements" add constraint "entitlements_source_check" CHECK (source = ANY (ARRAY['manual'::text, 'asaas'::text]));

alter table simulou_passou_private."mail_limits" add constraint "mail_limits_hits_check" CHECK (hits > 0);

alter table simulou_passou_private."mail_limits" add constraint "mail_limits_pkey" PRIMARY KEY (scope);

alter table simulou_passou_private."members" add constraint "members_pkey" PRIMARY KEY (user_id);

alter table simulou_passou_private."orders" add constraint "orders_checkout_method_check" CHECK (checkout_method = ANY (ARRAY['PIX'::text, 'CREDIT_CARD'::text]));

alter table simulou_passou_private."orders" add constraint "orders_offer_amount_check" CHECK (offer = 'legacy'::text AND amount = 2990 OR offer = 'module'::text AND (amount = ANY (ARRAY[2990, 3990])) AND prep_id IS NOT NULL OR offer = 'all'::text AND (amount = ANY (ARRAY[4990, 6990])) AND prep_id IS NOT NULL);

alter table simulou_passou_private."orders" add constraint "orders_payment_id_key" UNIQUE (payment_id);

alter table simulou_passou_private."orders" add constraint "orders_pkey" PRIMARY KEY (id);

alter table simulou_passou_private."orders" add constraint "orders_provider_mode_check" CHECK (provider_mode = ANY (ARRAY['sandbox'::text, 'production'::text]));

alter table simulou_passou_private."orders" add constraint "orders_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'paid'::text, 'declined'::text, 'refunded'::text, 'cancelled'::text]));

alter table simulou_passou_private."orders" add constraint "sp_access_months_valid" CHECK (access_months = ANY (ARRAY[6, 12]));

alter table simulou_passou_private."orders" add constraint "sp_annual_paid_expiry" CHECK (status <> 'paid'::text OR NOT annual_access OR (offer <> ALL (ARRAY['all'::text, 'module'::text])) OR access_expires_at IS NOT NULL);

alter table simulou_passou_private."orders" add constraint "sp_order_has_buyer" CHECK (user_id IS NOT NULL OR guest_key IS NOT NULL AND buyer_email IS NOT NULL);

alter table simulou_passou_private."payment_events" add constraint "payment_events_pkey" PRIMARY KEY (event_id);

alter table simulou_passou_private."product_identities" add constraint "product_identities_auth_email_key" UNIQUE (auth_email);

alter table simulou_passou_private."product_identities" add constraint "product_identities_auth_user_id_key" UNIQUE (auth_user_id);

alter table simulou_passou_private."product_identities" add constraint "product_identities_email_check" CHECK (email = lower(btrim(email)) AND length(email) <= 254);

alter table simulou_passou_private."product_identities" add constraint "product_identities_member_user_id_key" UNIQUE (member_user_id);

alter table simulou_passou_private."product_identities" add constraint "product_identities_pkey" PRIMARY KEY (email);

alter table simulou_passou_private."purchase_accounts" add constraint "purchase_accounts_pkey" PRIMARY KEY (email);

alter table simulou_passou_private."purchase_accounts" add constraint "purchase_accounts_user_id_key" UNIQUE (user_id);

alter table simulou_passou_private."purchase_mail" add constraint "purchase_mail_pkey" PRIMARY KEY (order_id);

alter table simulou_passou_private."refund_requests" add constraint "refund_requests_pkey" PRIMARY KEY (order_id);

alter table simulou_passou_private."settings" add constraint "settings_id_check" CHECK (id);

alter table simulou_passou_private."settings" add constraint "settings_pkey" PRIMARY KEY (id);

alter table simulou_passou_private."student_feedback" add constraint "student_feedback_message_check" CHECK (char_length(message) >= 5 AND char_length(message) <= 2000);

alter table simulou_passou_private."student_feedback" add constraint "student_feedback_pkey" PRIMARY KEY (id);

alter table simulou_passou_private."administrators" add constraint "administrators_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table simulou_passou_private."entitlements" add constraint "entitlements_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table simulou_passou_private."members" add constraint "members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table simulou_passou_private."orders" add constraint "orders_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table simulou_passou_private."payment_events" add constraint "payment_events_order_id_fkey" FOREIGN KEY (order_id) REFERENCES simulou_passou_private.orders(id);

alter table simulou_passou_private."purchase_accounts" add constraint "purchase_accounts_first_order_fkey" FOREIGN KEY (first_order) REFERENCES simulou_passou_private.orders(id);

alter table simulou_passou_private."purchase_mail" add constraint "purchase_mail_order_id_fkey" FOREIGN KEY (order_id) REFERENCES simulou_passou_private.orders(id) ON DELETE CASCADE;

alter table simulou_passou_private."refund_requests" add constraint "refund_requests_order_id_fkey" FOREIGN KEY (order_id) REFERENCES simulou_passou_private.orders(id);

alter table simulou_passou_private."student_feedback" add constraint "student_feedback_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX sp_guest_order_rate ON simulou_passou_private.orders USING btree (provider_mode, created_at) WHERE (guest_key IS NOT NULL);

CREATE UNIQUE INDEX sp_guest_pending_order ON simulou_passou_private.orders USING btree (guest_key, provider_mode) WHERE ((guest_key IS NOT NULL) AND (status = 'pending'::text));

CREATE INDEX sp_guest_unclaimed_email ON simulou_passou_private.orders USING btree (buyer_email, provider_mode) WHERE ((user_id IS NULL) AND (guest_key IS NOT NULL) AND (status = 'paid'::text));

CREATE UNIQUE INDEX sp_one_pending_order ON simulou_passou_private.orders USING btree (user_id) WHERE (status = 'pending'::text);

CREATE INDEX sp_order_owner ON simulou_passou_private.orders USING btree (user_id, created_at DESC);

CREATE INDEX sp_paid_checkout_order ON simulou_passou_private.orders USING btree (user_id, provider_mode) WHERE ((status = 'paid'::text) AND (prep_id IS NOT NULL));

CREATE INDEX student_feedback_recent ON simulou_passou_private.student_feedback USING btree (user_id, created_at DESC);

alter table simulou_passou_private."administrators" enable row level security;

alter table simulou_passou_private."asaas_offers" enable row level security;

alter table simulou_passou_private."catalog" enable row level security;

alter table simulou_passou_private."catalog_backups" enable row level security;

alter table simulou_passou_private."entitlements" enable row level security;

alter table simulou_passou_private."mail_limits" enable row level security;

alter table simulou_passou_private."members" enable row level security;

alter table simulou_passou_private."orders" enable row level security;

alter table simulou_passou_private."payment_events" enable row level security;

alter table simulou_passou_private."product_identities" enable row level security;

alter table simulou_passou_private."purchase_accounts" enable row level security;

alter table simulou_passou_private."purchase_mail" enable row level security;

alter table simulou_passou_private."refund_requests" enable row level security;

alter table simulou_passou_private."settings" enable row level security;

alter table simulou_passou_private."student_feedback" enable row level security;

grant all on all tables in schema simulou_passou_private to service_role;

commit;


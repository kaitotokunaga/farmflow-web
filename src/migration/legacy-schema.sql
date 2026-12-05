-- docker exec farmflow-pg-test pg_dump -U postgres --schema-only --no-owner --no-privileges -n public postgres（public を legacy に置換）2026-12-05
-- pg_dump の restrict / unrestrict の行と CREATE SCHEMA public は取り除いた
CREATE SCHEMA IF NOT EXISTS legacy;
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12 (Debian 17.12-1.pgdg13+1)
-- Dumped by pg_dump version 17.12 (Debian 17.12-1.pgdg13+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--



--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--



SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: __EFMigrationsHistory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy."__EFMigrationsHistory" (
    "MigrationId" character varying(150) NOT NULL,
    "ProductVersion" character varying(32) NOT NULL
);


--
-- Name: app_environment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.app_environment (
    id uuid NOT NULL,
    kind character varying(32) NOT NULL,
    labeled_at timestamp with time zone NOT NULL,
    host_snapshot character varying(256)
);


--
-- Name: auxiliary_quantity_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.auxiliary_quantity_types (
    id uuid NOT NULL,
    item_category_id uuid NOT NULL,
    name character varying(80) NOT NULL,
    unit_id uuid NOT NULL,
    sort_order integer NOT NULL,
    memo character varying(2000),
    is_suspended boolean NOT NULL
);


--
-- Name: backup_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.backup_history (
    id uuid NOT NULL,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone,
    status smallint NOT NULL,
    file_path character varying(2000),
    error_message character varying(2000),
    machine_id character varying(128) NOT NULL,
    schema_migration_id character varying(128)
);


--
-- Name: company_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.company_profiles (
    id uuid NOT NULL,
    organization_name character varying(200) NOT NULL,
    postal_code character varying(16),
    address character varying(400),
    phone character varying(40),
    representative_name character varying(80),
    has_invoice_registration boolean NOT NULL,
    invoice_registration_number character varying(14),
    invoice_effective_from date,
    bank_account_holder character varying(100),
    bank_account_number character varying(32),
    bank_account_type character varying(20),
    bank_branch_name character varying(100),
    bank_name character varying(100),
    seal_image_path character varying(400),
    seal_size_mm double precision,
    square_seal_image_path character varying(400),
    square_seal_size_mm double precision,
    logo_image_path character varying(400)
);


--
-- Name: consumption_tax_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.consumption_tax_rates (
    id uuid NOT NULL,
    tax_category_id uuid NOT NULL,
    rate_percent numeric(5,2) NOT NULL,
    effective_from date NOT NULL
);


--
-- Name: debug_fixture_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.debug_fixture_batches (
    id uuid NOT NULL,
    scenario_id character varying(80) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    note character varying(400)
);


--
-- Name: debug_fixture_entities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.debug_fixture_entities (
    id uuid NOT NULL,
    batch_id uuid NOT NULL,
    entity_kind character varying(40) NOT NULL,
    entity_id uuid NOT NULL
);


--
-- Name: edit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.edit_logs (
    id uuid NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    target_summary character varying(400) NOT NULL,
    before_summary character varying(2000) NOT NULL,
    after_summary character varying(2000) NOT NULL,
    action smallint NOT NULL
);


--
-- Name: edit_presences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.edit_presences (
    id uuid NOT NULL,
    target_type character varying(64) NOT NULL,
    target_id uuid NOT NULL,
    machine_id character varying(128) NOT NULL,
    last_heartbeat_at timestamp with time zone NOT NULL
);


--
-- Name: inventory_adjustment_auxiliaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.inventory_adjustment_auxiliaries (
    id uuid NOT NULL,
    inventory_adjustment_id uuid NOT NULL,
    auxiliary_quantity_type_id uuid NOT NULL,
    name_snapshot character varying(80) NOT NULL,
    unit_name_snapshot character varying(40) NOT NULL,
    quantity_before numeric(18,4) NOT NULL,
    quantity_after numeric(18,4) NOT NULL,
    quantity_delta numeric(18,4) NOT NULL
);


--
-- Name: inventory_adjustments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.inventory_adjustments (
    id uuid NOT NULL,
    spec_id uuid NOT NULL,
    partner_id uuid,
    quantity_before numeric(18,4) NOT NULL,
    quantity_after numeric(18,4) NOT NULL,
    quantity_delta numeric(18,4) NOT NULL,
    reason smallint NOT NULL,
    memo character varying(2000),
    occurred_at timestamp with time zone NOT NULL
);


--
-- Name: item_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.item_categories (
    id uuid NOT NULL,
    name character varying(80) NOT NULL,
    tracks_inventory boolean NOT NULL,
    split_inventory_by_supplier boolean NOT NULL,
    allows_surcharge boolean NOT NULL,
    allows_auxiliary_quantity boolean NOT NULL,
    uses_specs boolean NOT NULL,
    default_tax_category_id uuid NOT NULL,
    purchase_pricing_mode smallint NOT NULL,
    requires_strict_inbound_quantity boolean NOT NULL,
    is_suspended boolean NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    allows_own_harvest boolean DEFAULT false NOT NULL,
    allows_settlement_adjustment boolean DEFAULT false NOT NULL,
    print_spec_on_documents boolean DEFAULT true NOT NULL
);


--
-- Name: items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.items (
    id uuid NOT NULL,
    name character varying(200) NOT NULL,
    category_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    memo character varying(2000),
    is_suspended boolean NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: purchase_document_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.purchase_document_revisions (
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    revision_number integer NOT NULL,
    is_latest boolean NOT NULL,
    is_void boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    purchase_date date NOT NULL,
    default_partner_id uuid,
    memo character varying(2000),
    default_tax_category_id uuid NOT NULL,
    rounding_method smallint NOT NULL,
    invoice_registration_confirmed boolean NOT NULL,
    tax_excluded_total integer NOT NULL,
    internal_memo character varying(2000),
    delivery_date date
);


--
-- Name: purchase_line_auxiliaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.purchase_line_auxiliaries (
    id uuid NOT NULL,
    line_id uuid NOT NULL,
    auxiliary_quantity_type_id uuid NOT NULL,
    name_snapshot character varying(80) NOT NULL,
    unit_name_snapshot character varying(40) NOT NULL,
    quantity numeric(18,4) NOT NULL
);


--
-- Name: purchase_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.purchase_lines (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    sort_order integer NOT NULL,
    spec_id uuid NOT NULL,
    partner_id uuid NOT NULL,
    gross_quantity numeric(18,4),
    inbound_quantity numeric(18,4) NOT NULL,
    quantity numeric(18,4) NOT NULL,
    unit_price numeric NOT NULL,
    applied_unit_price_id uuid,
    line_amount integer NOT NULL,
    tax_category_id uuid NOT NULL,
    memo character varying(2000),
    internal_memo character varying(2000),
    unit_price_tax_mode smallint DEFAULT 0 NOT NULL
);


--
-- Name: sales_document_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.sales_document_revisions (
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    revision_number integer NOT NULL,
    is_latest boolean NOT NULL,
    is_void boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    sales_date date NOT NULL,
    customer_id uuid NOT NULL,
    default_tax_category_id uuid NOT NULL,
    rounding_method smallint NOT NULL,
    memo character varying(2000),
    tax_excluded_total integer NOT NULL,
    shipping_status smallint NOT NULL,
    internal_memo character varying(2000)
);


--
-- Name: sales_line_auxiliaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.sales_line_auxiliaries (
    id uuid NOT NULL,
    line_id uuid NOT NULL,
    auxiliary_quantity_type_id uuid NOT NULL,
    name_snapshot character varying(80) NOT NULL,
    unit_name_snapshot character varying(40) NOT NULL,
    quantity numeric(18,4) NOT NULL
);


--
-- Name: sales_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.sales_lines (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    sort_order integer NOT NULL,
    spec_id uuid NOT NULL,
    source_partner_id uuid,
    quantity numeric(18,4) NOT NULL,
    unit_price numeric NOT NULL,
    applied_unit_price_id uuid,
    apply_surcharge boolean NOT NULL,
    surcharge_unit_price integer NOT NULL,
    applied_surcharge_type_id uuid,
    surcharge_name_snapshot character varying(80),
    line_amount integer NOT NULL,
    surcharge_amount integer NOT NULL,
    tax_category_id uuid NOT NULL,
    memo character varying(2000),
    internal_memo character varying(2000),
    unit_price_tax_mode smallint DEFAULT 0 NOT NULL
);


--
-- Name: specs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.specs (
    id uuid NOT NULL,
    item_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    purchase_unit_price integer NOT NULL,
    sales_unit_price integer NOT NULL,
    is_base boolean NOT NULL,
    memo character varying(2000),
    is_suspended boolean NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: inventory_balance_auxiliaries; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

CREATE MATERIALIZED VIEW legacy.inventory_balance_auxiliaries AS
 WITH contrib AS (
         SELECT pl.spec_id,
                CASE
                    WHEN ic.split_inventory_by_supplier THEN pl.partner_id
                    ELSE NULL::uuid
                END AS partner_id,
            pla.auxiliary_quantity_type_id,
            pla.name_snapshot,
            pla.unit_name_snapshot,
            pla.quantity
           FROM (((((legacy.purchase_line_auxiliaries pla
             JOIN legacy.purchase_lines pl ON ((pl.id = pla.line_id)))
             JOIN legacy.purchase_document_revisions pr ON ((pr.id = pl.revision_id)))
             JOIN legacy.specs s ON ((s.id = pl.spec_id)))
             JOIN legacy.items i ON ((i.id = s.item_id)))
             JOIN legacy.item_categories ic ON ((ic.id = i.category_id)))
          WHERE (pr.is_latest AND (NOT pr.is_void) AND ic.tracks_inventory AND (pla.quantity <> (0)::numeric))
        UNION ALL
         SELECT sl.spec_id,
                CASE
                    WHEN ic.split_inventory_by_supplier THEN sl.source_partner_id
                    ELSE NULL::uuid
                END AS "case",
            sla.auxiliary_quantity_type_id,
            sla.name_snapshot,
            sla.unit_name_snapshot,
            (- sla.quantity)
           FROM (((((legacy.sales_line_auxiliaries sla
             JOIN legacy.sales_lines sl ON ((sl.id = sla.line_id)))
             JOIN legacy.sales_document_revisions sr ON ((sr.id = sl.revision_id)))
             JOIN legacy.specs s ON ((s.id = sl.spec_id)))
             JOIN legacy.items i ON ((i.id = s.item_id)))
             JOIN legacy.item_categories ic ON ((ic.id = i.category_id)))
          WHERE (sr.is_latest AND (NOT sr.is_void) AND ic.tracks_inventory AND (sla.quantity <> (0)::numeric))
        UNION ALL
         SELECT ia.spec_id,
                CASE
                    WHEN ic.split_inventory_by_supplier THEN ia.partner_id
                    ELSE NULL::uuid
                END AS "case",
            iaa.auxiliary_quantity_type_id,
            iaa.name_snapshot,
            iaa.unit_name_snapshot,
            iaa.quantity_delta
           FROM ((((legacy.inventory_adjustment_auxiliaries iaa
             JOIN legacy.inventory_adjustments ia ON ((ia.id = iaa.inventory_adjustment_id)))
             JOIN legacy.specs s ON ((s.id = ia.spec_id)))
             JOIN legacy.items i ON ((i.id = s.item_id)))
             JOIN legacy.item_categories ic ON ((ic.id = i.category_id)))
          WHERE (ic.tracks_inventory AND (iaa.quantity_delta <> (0)::numeric))
        )
 SELECT spec_id,
    partner_id,
    auxiliary_quantity_type_id,
    max((name_snapshot)::text) AS name_snapshot,
    max((unit_name_snapshot)::text) AS unit_name_snapshot,
    sum(quantity) AS quantity
   FROM contrib
  GROUP BY spec_id, partner_id, auxiliary_quantity_type_id
 HAVING (sum(quantity) <> (0)::numeric)
  WITH NO DATA;


--
-- Name: inventory_balances; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

CREATE MATERIALIZED VIEW legacy.inventory_balances AS
 WITH contrib AS (
         SELECT pl.spec_id,
                CASE
                    WHEN ic.split_inventory_by_supplier THEN pl.partner_id
                    ELSE NULL::uuid
                END AS partner_id,
            pl.inbound_quantity AS quantity
           FROM ((((legacy.purchase_lines pl
             JOIN legacy.purchase_document_revisions pr ON ((pr.id = pl.revision_id)))
             JOIN legacy.specs s ON ((s.id = pl.spec_id)))
             JOIN legacy.items i ON ((i.id = s.item_id)))
             JOIN legacy.item_categories ic ON ((ic.id = i.category_id)))
          WHERE (pr.is_latest AND (NOT pr.is_void) AND ic.tracks_inventory)
        UNION ALL
         SELECT sl.spec_id,
                CASE
                    WHEN ic.split_inventory_by_supplier THEN sl.source_partner_id
                    ELSE NULL::uuid
                END AS "case",
            (- sl.quantity)
           FROM ((((legacy.sales_lines sl
             JOIN legacy.sales_document_revisions sr ON ((sr.id = sl.revision_id)))
             JOIN legacy.specs s ON ((s.id = sl.spec_id)))
             JOIN legacy.items i ON ((i.id = s.item_id)))
             JOIN legacy.item_categories ic ON ((ic.id = i.category_id)))
          WHERE (sr.is_latest AND (NOT sr.is_void) AND ic.tracks_inventory)
        UNION ALL
         SELECT ia.spec_id,
                CASE
                    WHEN ic.split_inventory_by_supplier THEN ia.partner_id
                    ELSE NULL::uuid
                END AS "case",
            ia.quantity_delta
           FROM (((legacy.inventory_adjustments ia
             JOIN legacy.specs s ON ((s.id = ia.spec_id)))
             JOIN legacy.items i ON ((i.id = s.item_id)))
             JOIN legacy.item_categories ic ON ((ic.id = i.category_id)))
          WHERE ic.tracks_inventory
        )
 SELECT spec_id,
    partner_id,
    sum(quantity) AS quantity
   FROM contrib
  GROUP BY spec_id, partner_id
  WITH NO DATA;


--
-- Name: mv_document_daily_totals; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

CREATE MATERIALIZED VIEW legacy.mv_document_daily_totals AS
 SELECT pr.purchase_date AS biz_date,
    (0)::smallint AS stream,
    (count(*))::integer AS doc_count,
    (COALESCE(sum(pr.tax_excluded_total), (0)::bigint))::integer AS amount_total
   FROM legacy.purchase_document_revisions pr
  WHERE (pr.is_latest AND (NOT pr.is_void))
  GROUP BY pr.purchase_date
UNION ALL
 SELECT sr.sales_date AS biz_date,
    (1)::smallint AS stream,
    (count(*))::integer AS doc_count,
    (COALESCE(sum(sr.tax_excluded_total), (0)::bigint))::integer AS amount_total
   FROM legacy.sales_document_revisions sr
  WHERE (sr.is_latest AND (NOT sr.is_void))
  GROUP BY sr.sales_date
  WITH NO DATA;


--
-- Name: partners; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.partners (
    id uuid NOT NULL,
    name character varying(200) NOT NULL,
    is_supplier boolean NOT NULL,
    is_customer boolean NOT NULL,
    is_system_company boolean NOT NULL,
    phone character varying(40),
    postal_code character varying(16),
    address character varying(400),
    memo character varying(2000),
    has_invoice_registration boolean NOT NULL,
    invoice_registration_number character varying(14),
    invoice_effective_from date,
    is_suspended boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: purchase_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.purchase_documents (
    id uuid NOT NULL,
    document_number character varying(32) NOT NULL,
    kind smallint NOT NULL,
    current_settlement_unit_id uuid,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: sales_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.sales_documents (
    id uuid NOT NULL,
    document_number character varying(32) NOT NULL,
    current_settlement_unit_id uuid,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: settlement_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_allocations (
    id uuid NOT NULL,
    entry_id uuid NOT NULL,
    receivable_unit_id uuid,
    payable_unit_id uuid,
    amount integer NOT NULL,
    is_cancelled boolean NOT NULL,
    allocation_date date DEFAULT '-infinity'::date NOT NULL,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT '-infinity'::timestamp with time zone NOT NULL,
    CONSTRAINT ck_settlement_allocations_amount_positive CHECK ((amount > 0)),
    CONSTRAINT ck_settlement_allocations_one_side CHECK ((((receivable_unit_id IS NOT NULL) AND (payable_unit_id IS NULL)) OR ((receivable_unit_id IS NULL) AND (payable_unit_id IS NOT NULL))))
);


--
-- Name: settlement_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_entries (
    id uuid NOT NULL,
    kind smallint NOT NULL,
    entry_date date NOT NULL,
    primary_partner_id uuid NOT NULL,
    memo character varying(2000),
    amount integer NOT NULL,
    is_cancelled boolean NOT NULL,
    receivable_unit_id uuid,
    payable_unit_id uuid,
    carryover_from_unit_id uuid,
    carryover_to_unit_id uuid,
    created_at timestamp with time zone NOT NULL,
    cancelled_at timestamp with time zone,
    replaces_entry_id uuid
);


--
-- Name: settlement_refund_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_refund_allocations (
    id uuid NOT NULL,
    source_entry_id uuid NOT NULL,
    refund_entry_id uuid NOT NULL,
    amount integer NOT NULL,
    is_cancelled boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    cancelled_at timestamp with time zone,
    CONSTRAINT ck_settlement_refund_allocations_amount_positive CHECK ((amount > 0)),
    CONSTRAINT ck_settlement_refund_allocations_distinct_entries CHECK ((source_entry_id <> refund_entry_id))
);


--
-- Name: settlement_unit_document_refs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_unit_document_refs (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    purchase_document_id uuid,
    purchase_document_revision_id uuid,
    sales_document_id uuid,
    sales_document_revision_id uuid,
    CONSTRAINT ck_settlement_unit_document_refs_one_side CHECK ((((purchase_document_id IS NOT NULL) AND (purchase_document_revision_id IS NOT NULL) AND (sales_document_id IS NULL) AND (sales_document_revision_id IS NULL)) OR ((sales_document_id IS NOT NULL) AND (sales_document_revision_id IS NOT NULL) AND (purchase_document_id IS NULL) AND (purchase_document_revision_id IS NULL))))
);


--
-- Name: settlement_unit_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_unit_revisions (
    id uuid NOT NULL,
    unit_id uuid NOT NULL,
    revision_number integer NOT NULL,
    is_latest boolean NOT NULL,
    is_void boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    partner_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    issue_date date NOT NULL,
    memo character varying(2000),
    delivery_status smallint NOT NULL,
    reconciliation_status smallint NOT NULL,
    cash_progress smallint NOT NULL,
    documents_total_excluding_tax integer NOT NULL,
    adjustments_total_excluding_tax integer NOT NULL,
    tax_total integer NOT NULL,
    clearing_amount integer NOT NULL,
    offset_amount integer NOT NULL,
    carryover_amount integer NOT NULL,
    target_amount integer NOT NULL,
    allocated_cash_total integer NOT NULL,
    difference integer NOT NULL,
    transfer_due_date date,
    internal_memo character varying(2000),
    seal_choice integer DEFAULT 0 NOT NULL,
    CONSTRAINT ck_settlement_unit_revisions_transfer_due_date CHECK (((transfer_due_date IS NULL) OR (transfer_due_date >= issue_date)))
);


--
-- Name: settlement_units; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_units (
    id uuid NOT NULL,
    kind smallint NOT NULL,
    unit_number character varying(32) NOT NULL,
    has_been_fully_settled boolean NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: mv_partner_activity_summaries; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

CREATE MATERIALIZED VIEW legacy.mv_partner_activity_summaries AS
 WITH unconfirmed_payable_revisions AS (
         SELECT DISTINCT dref.revision_id
           FROM ((((((legacy.settlement_unit_document_refs dref
             JOIN legacy.purchase_documents pd ON ((pd.id = dref.purchase_document_id)))
             JOIN legacy.purchase_document_revisions pr_1 ON (((pr_1.document_id = pd.id) AND pr_1.is_latest AND (NOT pr_1.is_void))))
             JOIN legacy.purchase_lines pl ON ((pl.revision_id = pr_1.id)))
             JOIN legacy.specs s_1 ON ((s_1.id = pl.spec_id)))
             JOIN legacy.items i ON ((i.id = s_1.item_id)))
             JOIN legacy.item_categories ic ON ((ic.id = i.category_id)))
          WHERE ((pd.kind = 0) AND (ic.purchase_pricing_mode = 1) AND (pl.quantity = (0)::numeric))
        ), units AS (
         SELECT r.partner_id,
            u.kind,
            (sum(GREATEST(0, (r.target_amount - r.allocated_cash_total))))::integer AS open_amt,
            (sum(
                CASE
                    WHEN ((u.kind = 1) AND (uconf.revision_id IS NOT NULL)) THEN 0
                    ELSE r.target_amount
                END))::integer AS target_amt
           FROM ((legacy.settlement_unit_revisions r
             JOIN legacy.settlement_units u ON ((u.id = r.unit_id)))
             LEFT JOIN unconfirmed_payable_revisions uconf ON ((uconf.revision_id = r.id)))
          WHERE (r.is_latest AND (NOT r.is_void))
          GROUP BY r.partner_id, u.kind
        ), purchases AS (
         SELECT r.default_partner_id AS partner_id,
            (count(DISTINCT d.id))::integer AS purchase_count,
            (COALESCE(sum(pl.line_amount) FILTER (WHERE ((d.current_settlement_unit_id IS NULL) AND (pl.unit_price_tax_mode = 0))), (0)::bigint))::integer AS unassigned_payable_ex,
            (COALESCE(sum(pl.line_amount) FILTER (WHERE ((d.current_settlement_unit_id IS NULL) AND (pl.unit_price_tax_mode = 1))), (0)::bigint))::integer AS unassigned_payable_inc
           FROM ((legacy.purchase_document_revisions r
             JOIN legacy.purchase_documents d ON ((d.id = r.document_id)))
             LEFT JOIN legacy.purchase_lines pl ON ((pl.revision_id = r.id)))
          WHERE (r.is_latest AND (NOT r.is_void) AND (d.kind = 0) AND (r.default_partner_id IS NOT NULL))
          GROUP BY r.default_partner_id
        ), sales AS (
         SELECT r.customer_id AS partner_id,
            (count(DISTINCT d.id))::integer AS sales_count,
            (COALESCE(sum(sl.line_amount) FILTER (WHERE ((d.current_settlement_unit_id IS NULL) AND (sl.unit_price_tax_mode = 0))), (0)::bigint))::integer AS unassigned_receivable_ex,
            (COALESCE(sum(sl.line_amount) FILTER (WHERE ((d.current_settlement_unit_id IS NULL) AND (sl.unit_price_tax_mode = 1))), (0)::bigint))::integer AS unassigned_receivable_inc
           FROM ((legacy.sales_document_revisions r
             JOIN legacy.sales_documents d ON ((d.id = r.document_id)))
             LEFT JOIN legacy.sales_lines sl ON ((sl.revision_id = r.id)))
          WHERE (r.is_latest AND (NOT r.is_void))
          GROUP BY r.customer_id
        ), claim AS (
         SELECT settlement_allocations.entry_id,
            (sum(settlement_allocations.amount))::integer AS amt
           FROM legacy.settlement_allocations
          WHERE (NOT settlement_allocations.is_cancelled)
          GROUP BY settlement_allocations.entry_id
        ), refund_src AS (
         SELECT settlement_refund_allocations.source_entry_id,
            (sum(settlement_refund_allocations.amount))::integer AS amt
           FROM legacy.settlement_refund_allocations
          WHERE (NOT settlement_refund_allocations.is_cancelled)
          GROUP BY settlement_refund_allocations.source_entry_id
        ), refund_dst AS (
         SELECT settlement_refund_allocations.refund_entry_id,
            (sum(settlement_refund_allocations.amount))::integer AS amt
           FROM legacy.settlement_refund_allocations
          WHERE (NOT settlement_refund_allocations.is_cancelled)
          GROUP BY settlement_refund_allocations.refund_entry_id
        ), cash_kind AS (
         SELECT e.primary_partner_id,
            e.kind,
            (sum(e.amount))::integer AS tx_total,
            (sum(COALESCE(c.amt, 0)))::integer AS claim_total,
            (sum(
                CASE
                    WHEN (e.amount > 0) THEN ((e.amount - COALESCE(c.amt, 0)) - COALESCE(rs.amt, 0))
                    ELSE 0
                END))::integer AS from_entries,
            (sum(
                CASE
                    WHEN (e.amount < 0) THEN GREATEST(0, ((- e.amount) - COALESCE(rd.amt, 0)))
                    ELSE 0
                END))::integer AS unlinked
           FROM (((legacy.settlement_entries e
             LEFT JOIN claim c ON ((c.entry_id = e.id)))
             LEFT JOIN refund_src rs ON ((rs.source_entry_id = e.id)))
             LEFT JOIN refund_dst rd ON ((rd.refund_entry_id = e.id)))
          WHERE ((NOT e.is_cancelled) AND (e.kind = ANY (ARRAY[0, 1])))
          GROUP BY e.primary_partner_id, e.kind
        ), balances AS (
         SELECT cash_kind.primary_partner_id,
            cash_kind.kind,
                CASE
                    WHEN (cash_kind.unlinked > 0) THEN (cash_kind.tx_total - cash_kind.claim_total)
                    ELSE cash_kind.from_entries
                END AS balance
           FROM cash_kind
        )
 SELECT p.id AS partner_id,
    p.name AS partner_name,
    p.is_supplier,
    p.is_customer,
    COALESCE(ur.open_amt, 0) AS receivable_open,
    COALESCE(up.open_amt, 0) AS payable_open,
    COALESCE(s.unassigned_receivable_ex, 0) AS unassigned_receivable_tax_excluded,
    COALESCE(s.unassigned_receivable_inc, 0) AS unassigned_receivable_tax_included,
    COALESCE(pr.unassigned_payable_ex, 0) AS unassigned_payable_tax_excluded,
    COALESCE(pr.unassigned_payable_inc, 0) AS unassigned_payable_tax_included,
    COALESCE(br.balance, 0) AS deposit_balance,
    COALESCE(bd.balance, 0) AS prepaid_balance,
    COALESCE(pr.purchase_count, 0) AS purchase_count,
    COALESCE(up.target_amt, 0) AS payable_target_total,
    COALESCE(s.sales_count, 0) AS sales_count,
    COALESCE(ur.target_amt, 0) AS receivable_target_total
   FROM ((((((legacy.partners p
     LEFT JOIN units ur ON (((ur.partner_id = p.id) AND (ur.kind = 0))))
     LEFT JOIN units up ON (((up.partner_id = p.id) AND (up.kind = 1))))
     LEFT JOIN purchases pr ON ((pr.partner_id = p.id)))
     LEFT JOIN sales s ON ((s.partner_id = p.id)))
     LEFT JOIN balances br ON (((br.primary_partner_id = p.id) AND (br.kind = 0))))
     LEFT JOIN balances bd ON (((bd.primary_partner_id = p.id) AND (bd.kind = 1))))
  WHERE ((NOT p.is_system_company) AND (NOT p.is_suspended))
  WITH NO DATA;


--
-- Name: number_sequences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.number_sequences (
    id uuid NOT NULL,
    scope character varying(8) NOT NULL,
    period character varying(6) NOT NULL,
    last_value integer NOT NULL
);


--
-- Name: rounding_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.rounding_rules (
    id uuid NOT NULL,
    target smallint NOT NULL,
    method smallint NOT NULL,
    effective_from date NOT NULL
);


--
-- Name: settlement_offset_generations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_offset_generations (
    id uuid NOT NULL,
    entry_id uuid NOT NULL,
    generation_number integer NOT NULL,
    amount integer NOT NULL,
    is_latest boolean NOT NULL
);


--
-- Name: settlement_print_line_specs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_print_line_specs (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    document_id uuid NOT NULL,
    line_id uuid NOT NULL,
    show_spec boolean NOT NULL
);


--
-- Name: settlement_print_merge_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_print_merge_groups (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    display_partner_id uuid,
    sort_order integer NOT NULL,
    memo character varying(2000),
    display_date date,
    display_item_id uuid,
    show_spec boolean DEFAULT true NOT NULL
);


--
-- Name: settlement_print_merge_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_print_merge_members (
    id uuid NOT NULL,
    group_id uuid NOT NULL,
    document_id uuid NOT NULL,
    line_id uuid NOT NULL,
    spec_id uuid NOT NULL,
    source_partner_id uuid
);


--
-- Name: settlement_unit_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_unit_lines (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    sort_order integer NOT NULL,
    name character varying(200) NOT NULL,
    quantity numeric(18,4) NOT NULL,
    measure_unit_id uuid,
    unit_name character varying(40) NOT NULL,
    unit_price numeric NOT NULL,
    sign smallint NOT NULL,
    amount_excluding_tax integer NOT NULL,
    tax_category_id uuid NOT NULL,
    memo character varying(2000),
    spec_id uuid,
    unit_price_tax_mode smallint DEFAULT 0 NOT NULL
);


--
-- Name: settlement_unit_offset_refs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_unit_offset_refs (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    offset_entry_id uuid NOT NULL,
    amount integer NOT NULL
);


--
-- Name: settlement_unit_tax_buckets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.settlement_unit_tax_buckets (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    tax_category_id uuid NOT NULL,
    name_snapshot character varying(80) NOT NULL,
    rate_percent numeric(5,2) NOT NULL,
    tax_excluded integer NOT NULL,
    tax_amount integer NOT NULL,
    tax_included integer DEFAULT 0 NOT NULL
);


--
-- Name: stock_thresholds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.stock_thresholds (
    id uuid NOT NULL,
    item_id uuid NOT NULL,
    max_quantity numeric(18,4) NOT NULL,
    low_quantity numeric(18,4) NOT NULL,
    spec_id uuid
);


--
-- Name: surcharge_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.surcharge_types (
    id uuid NOT NULL,
    item_category_id uuid NOT NULL,
    name character varying(80) NOT NULL,
    surcharge_unit_price integer NOT NULL,
    sort_order integer NOT NULL,
    memo character varying(2000),
    is_suspended boolean NOT NULL
);


--
-- Name: tax_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.tax_categories (
    id uuid NOT NULL,
    name character varying(80) NOT NULL,
    is_zero_rate boolean NOT NULL,
    sort_order integer NOT NULL,
    is_suspended boolean NOT NULL
);


--
-- Name: unit_price_exceptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.unit_price_exceptions (
    id uuid NOT NULL,
    partner_id uuid NOT NULL,
    spec_id uuid NOT NULL,
    effective_from date NOT NULL,
    purchase_unit_price integer NOT NULL,
    sales_unit_price integer NOT NULL
);


--
-- Name: units; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE legacy.units (
    id uuid NOT NULL,
    name character varying(40) NOT NULL,
    is_suspended boolean NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: __EFMigrationsHistory PK___EFMigrationsHistory; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy."__EFMigrationsHistory"
    ADD CONSTRAINT "PK___EFMigrationsHistory" PRIMARY KEY ("MigrationId");


--
-- Name: app_environment PK_app_environment; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.app_environment
    ADD CONSTRAINT "PK_app_environment" PRIMARY KEY (id);


--
-- Name: auxiliary_quantity_types PK_auxiliary_quantity_types; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.auxiliary_quantity_types
    ADD CONSTRAINT "PK_auxiliary_quantity_types" PRIMARY KEY (id);


--
-- Name: backup_history PK_backup_history; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.backup_history
    ADD CONSTRAINT "PK_backup_history" PRIMARY KEY (id);


--
-- Name: company_profiles PK_company_profiles; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.company_profiles
    ADD CONSTRAINT "PK_company_profiles" PRIMARY KEY (id);


--
-- Name: consumption_tax_rates PK_consumption_tax_rates; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.consumption_tax_rates
    ADD CONSTRAINT "PK_consumption_tax_rates" PRIMARY KEY (id);


--
-- Name: debug_fixture_batches PK_debug_fixture_batches; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.debug_fixture_batches
    ADD CONSTRAINT "PK_debug_fixture_batches" PRIMARY KEY (id);


--
-- Name: debug_fixture_entities PK_debug_fixture_entities; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.debug_fixture_entities
    ADD CONSTRAINT "PK_debug_fixture_entities" PRIMARY KEY (id);


--
-- Name: edit_logs PK_edit_logs; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.edit_logs
    ADD CONSTRAINT "PK_edit_logs" PRIMARY KEY (id);


--
-- Name: edit_presences PK_edit_presences; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.edit_presences
    ADD CONSTRAINT "PK_edit_presences" PRIMARY KEY (id);


--
-- Name: inventory_adjustment_auxiliaries PK_inventory_adjustment_auxiliaries; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.inventory_adjustment_auxiliaries
    ADD CONSTRAINT "PK_inventory_adjustment_auxiliaries" PRIMARY KEY (id);


--
-- Name: inventory_adjustments PK_inventory_adjustments; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.inventory_adjustments
    ADD CONSTRAINT "PK_inventory_adjustments" PRIMARY KEY (id);


--
-- Name: item_categories PK_item_categories; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.item_categories
    ADD CONSTRAINT "PK_item_categories" PRIMARY KEY (id);


--
-- Name: items PK_items; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.items
    ADD CONSTRAINT "PK_items" PRIMARY KEY (id);


--
-- Name: number_sequences PK_number_sequences; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.number_sequences
    ADD CONSTRAINT "PK_number_sequences" PRIMARY KEY (id);


--
-- Name: partners PK_partners; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.partners
    ADD CONSTRAINT "PK_partners" PRIMARY KEY (id);


--
-- Name: purchase_document_revisions PK_purchase_document_revisions; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_document_revisions
    ADD CONSTRAINT "PK_purchase_document_revisions" PRIMARY KEY (id);


--
-- Name: purchase_documents PK_purchase_documents; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_documents
    ADD CONSTRAINT "PK_purchase_documents" PRIMARY KEY (id);


--
-- Name: purchase_line_auxiliaries PK_purchase_line_auxiliaries; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_line_auxiliaries
    ADD CONSTRAINT "PK_purchase_line_auxiliaries" PRIMARY KEY (id);


--
-- Name: purchase_lines PK_purchase_lines; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_lines
    ADD CONSTRAINT "PK_purchase_lines" PRIMARY KEY (id);


--
-- Name: rounding_rules PK_rounding_rules; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.rounding_rules
    ADD CONSTRAINT "PK_rounding_rules" PRIMARY KEY (id);


--
-- Name: sales_document_revisions PK_sales_document_revisions; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_document_revisions
    ADD CONSTRAINT "PK_sales_document_revisions" PRIMARY KEY (id);


--
-- Name: sales_documents PK_sales_documents; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_documents
    ADD CONSTRAINT "PK_sales_documents" PRIMARY KEY (id);


--
-- Name: sales_line_auxiliaries PK_sales_line_auxiliaries; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_line_auxiliaries
    ADD CONSTRAINT "PK_sales_line_auxiliaries" PRIMARY KEY (id);


--
-- Name: sales_lines PK_sales_lines; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_lines
    ADD CONSTRAINT "PK_sales_lines" PRIMARY KEY (id);


--
-- Name: settlement_allocations PK_settlement_allocations; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_allocations
    ADD CONSTRAINT "PK_settlement_allocations" PRIMARY KEY (id);


--
-- Name: settlement_entries PK_settlement_entries; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_entries
    ADD CONSTRAINT "PK_settlement_entries" PRIMARY KEY (id);


--
-- Name: settlement_offset_generations PK_settlement_offset_generations; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_offset_generations
    ADD CONSTRAINT "PK_settlement_offset_generations" PRIMARY KEY (id);


--
-- Name: settlement_print_line_specs PK_settlement_print_line_specs; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_line_specs
    ADD CONSTRAINT "PK_settlement_print_line_specs" PRIMARY KEY (id);


--
-- Name: settlement_print_merge_groups PK_settlement_print_merge_groups; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_merge_groups
    ADD CONSTRAINT "PK_settlement_print_merge_groups" PRIMARY KEY (id);


--
-- Name: settlement_print_merge_members PK_settlement_print_merge_members; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_merge_members
    ADD CONSTRAINT "PK_settlement_print_merge_members" PRIMARY KEY (id);


--
-- Name: settlement_refund_allocations PK_settlement_refund_allocations; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_refund_allocations
    ADD CONSTRAINT "PK_settlement_refund_allocations" PRIMARY KEY (id);


--
-- Name: settlement_unit_document_refs PK_settlement_unit_document_refs; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_document_refs
    ADD CONSTRAINT "PK_settlement_unit_document_refs" PRIMARY KEY (id);


--
-- Name: settlement_unit_lines PK_settlement_unit_lines; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_lines
    ADD CONSTRAINT "PK_settlement_unit_lines" PRIMARY KEY (id);


--
-- Name: settlement_unit_offset_refs PK_settlement_unit_offset_refs; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_offset_refs
    ADD CONSTRAINT "PK_settlement_unit_offset_refs" PRIMARY KEY (id);


--
-- Name: settlement_unit_revisions PK_settlement_unit_revisions; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_revisions
    ADD CONSTRAINT "PK_settlement_unit_revisions" PRIMARY KEY (id);


--
-- Name: settlement_unit_tax_buckets PK_settlement_unit_tax_buckets; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_tax_buckets
    ADD CONSTRAINT "PK_settlement_unit_tax_buckets" PRIMARY KEY (id);


--
-- Name: settlement_units PK_settlement_units; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_units
    ADD CONSTRAINT "PK_settlement_units" PRIMARY KEY (id);


--
-- Name: specs PK_specs; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.specs
    ADD CONSTRAINT "PK_specs" PRIMARY KEY (id);


--
-- Name: stock_thresholds PK_stock_thresholds; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.stock_thresholds
    ADD CONSTRAINT "PK_stock_thresholds" PRIMARY KEY (id);


--
-- Name: surcharge_types PK_surcharge_types; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.surcharge_types
    ADD CONSTRAINT "PK_surcharge_types" PRIMARY KEY (id);


--
-- Name: tax_categories PK_tax_categories; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.tax_categories
    ADD CONSTRAINT "PK_tax_categories" PRIMARY KEY (id);


--
-- Name: unit_price_exceptions PK_unit_price_exceptions; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.unit_price_exceptions
    ADD CONSTRAINT "PK_unit_price_exceptions" PRIMARY KEY (id);


--
-- Name: units PK_units; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.units
    ADD CONSTRAINT "PK_units" PRIMARY KEY (id);


--
-- Name: IX_auxiliary_quantity_types_item_category_id_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_auxiliary_quantity_types_item_category_id_sort_order" ON legacy.auxiliary_quantity_types USING btree (item_category_id, sort_order);


--
-- Name: IX_auxiliary_quantity_types_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_auxiliary_quantity_types_unit_id" ON legacy.auxiliary_quantity_types USING btree (unit_id);


--
-- Name: IX_backup_history_started_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_backup_history_started_at" ON legacy.backup_history USING btree (started_at);


--
-- Name: IX_consumption_tax_rates_tax_category_id_effective_from; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_consumption_tax_rates_tax_category_id_effective_from" ON legacy.consumption_tax_rates USING btree (tax_category_id, effective_from);


--
-- Name: IX_debug_fixture_batches_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_debug_fixture_batches_created_at" ON legacy.debug_fixture_batches USING btree (created_at);


--
-- Name: IX_debug_fixture_entities_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_debug_fixture_entities_batch_id" ON legacy.debug_fixture_entities USING btree (batch_id);


--
-- Name: IX_debug_fixture_entities_entity_kind_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_debug_fixture_entities_entity_kind_entity_id" ON legacy.debug_fixture_entities USING btree (entity_kind, entity_id);


--
-- Name: IX_edit_logs_occurred_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_edit_logs_occurred_at" ON legacy.edit_logs USING btree (occurred_at);


--
-- Name: IX_edit_presences_last_heartbeat_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_edit_presences_last_heartbeat_at" ON legacy.edit_presences USING btree (last_heartbeat_at);


--
-- Name: IX_edit_presences_target_type_target_id_machine_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_edit_presences_target_type_target_id_machine_id" ON legacy.edit_presences USING btree (target_type, target_id, machine_id);


--
-- Name: IX_inventory_adjustment_auxiliaries_auxiliary_quantity_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_inventory_adjustment_auxiliaries_auxiliary_quantity_type_id" ON legacy.inventory_adjustment_auxiliaries USING btree (auxiliary_quantity_type_id);


--
-- Name: IX_inventory_adjustment_auxiliaries_inventory_adjustment_id_au~; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_inventory_adjustment_auxiliaries_inventory_adjustment_id_au~" ON legacy.inventory_adjustment_auxiliaries USING btree (inventory_adjustment_id, auxiliary_quantity_type_id);


--
-- Name: IX_inventory_adjustments_occurred_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_inventory_adjustments_occurred_at" ON legacy.inventory_adjustments USING btree (occurred_at);


--
-- Name: IX_inventory_adjustments_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_inventory_adjustments_partner_id" ON legacy.inventory_adjustments USING btree (partner_id);


--
-- Name: IX_inventory_adjustments_spec_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_inventory_adjustments_spec_id" ON legacy.inventory_adjustments USING btree (spec_id);


--
-- Name: IX_item_categories_default_tax_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_item_categories_default_tax_category_id" ON legacy.item_categories USING btree (default_tax_category_id);


--
-- Name: IX_item_categories_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_item_categories_name" ON legacy.item_categories USING btree (name);


--
-- Name: IX_item_categories_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_item_categories_sort_order" ON legacy.item_categories USING btree (sort_order);


--
-- Name: IX_items_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_items_category_id" ON legacy.items USING btree (category_id);


--
-- Name: IX_items_category_id_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_items_category_id_sort_order" ON legacy.items USING btree (category_id, sort_order);


--
-- Name: IX_items_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_items_name" ON legacy.items USING btree (name);


--
-- Name: IX_items_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_items_unit_id" ON legacy.items USING btree (unit_id);


--
-- Name: IX_number_sequences_scope_period; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_number_sequences_scope_period" ON legacy.number_sequences USING btree (scope, period);


--
-- Name: IX_partners_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_partners_name" ON legacy.partners USING btree (name);


--
-- Name: IX_purchase_document_revisions_default_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_document_revisions_default_partner_id" ON legacy.purchase_document_revisions USING btree (default_partner_id);


--
-- Name: IX_purchase_document_revisions_default_tax_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_document_revisions_default_tax_category_id" ON legacy.purchase_document_revisions USING btree (default_tax_category_id);


--
-- Name: IX_purchase_document_revisions_document_id_revision_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_purchase_document_revisions_document_id_revision_number" ON legacy.purchase_document_revisions USING btree (document_id, revision_number);


--
-- Name: IX_purchase_documents_current_settlement_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_documents_current_settlement_unit_id" ON legacy.purchase_documents USING btree (current_settlement_unit_id);


--
-- Name: IX_purchase_documents_document_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_purchase_documents_document_number" ON legacy.purchase_documents USING btree (document_number);


--
-- Name: IX_purchase_line_auxiliaries_auxiliary_quantity_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_line_auxiliaries_auxiliary_quantity_type_id" ON legacy.purchase_line_auxiliaries USING btree (auxiliary_quantity_type_id);


--
-- Name: IX_purchase_line_auxiliaries_line_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_line_auxiliaries_line_id" ON legacy.purchase_line_auxiliaries USING btree (line_id);


--
-- Name: IX_purchase_lines_applied_unit_price_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_lines_applied_unit_price_id" ON legacy.purchase_lines USING btree (applied_unit_price_id);


--
-- Name: IX_purchase_lines_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_lines_partner_id" ON legacy.purchase_lines USING btree (partner_id);


--
-- Name: IX_purchase_lines_revision_id_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_lines_revision_id_sort_order" ON legacy.purchase_lines USING btree (revision_id, sort_order);


--
-- Name: IX_purchase_lines_spec_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_lines_spec_id" ON legacy.purchase_lines USING btree (spec_id);


--
-- Name: IX_purchase_lines_tax_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_purchase_lines_tax_category_id" ON legacy.purchase_lines USING btree (tax_category_id);


--
-- Name: IX_rounding_rules_target_effective_from; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_rounding_rules_target_effective_from" ON legacy.rounding_rules USING btree (target, effective_from);


--
-- Name: IX_sales_document_revisions_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_document_revisions_customer_id" ON legacy.sales_document_revisions USING btree (customer_id);


--
-- Name: IX_sales_document_revisions_default_tax_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_document_revisions_default_tax_category_id" ON legacy.sales_document_revisions USING btree (default_tax_category_id);


--
-- Name: IX_sales_document_revisions_document_id_revision_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_sales_document_revisions_document_id_revision_number" ON legacy.sales_document_revisions USING btree (document_id, revision_number);


--
-- Name: IX_sales_documents_current_settlement_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_documents_current_settlement_unit_id" ON legacy.sales_documents USING btree (current_settlement_unit_id);


--
-- Name: IX_sales_documents_document_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_sales_documents_document_number" ON legacy.sales_documents USING btree (document_number);


--
-- Name: IX_sales_line_auxiliaries_auxiliary_quantity_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_line_auxiliaries_auxiliary_quantity_type_id" ON legacy.sales_line_auxiliaries USING btree (auxiliary_quantity_type_id);


--
-- Name: IX_sales_line_auxiliaries_line_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_line_auxiliaries_line_id" ON legacy.sales_line_auxiliaries USING btree (line_id);


--
-- Name: IX_sales_lines_applied_surcharge_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_lines_applied_surcharge_type_id" ON legacy.sales_lines USING btree (applied_surcharge_type_id);


--
-- Name: IX_sales_lines_applied_unit_price_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_lines_applied_unit_price_id" ON legacy.sales_lines USING btree (applied_unit_price_id);


--
-- Name: IX_sales_lines_revision_id_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_lines_revision_id_sort_order" ON legacy.sales_lines USING btree (revision_id, sort_order);


--
-- Name: IX_sales_lines_source_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_lines_source_partner_id" ON legacy.sales_lines USING btree (source_partner_id);


--
-- Name: IX_sales_lines_spec_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_lines_spec_id" ON legacy.sales_lines USING btree (spec_id);


--
-- Name: IX_sales_lines_tax_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_sales_lines_tax_category_id" ON legacy.sales_lines USING btree (tax_category_id);


--
-- Name: IX_settlement_entries_carryover_from_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_entries_carryover_from_unit_id" ON legacy.settlement_entries USING btree (carryover_from_unit_id);


--
-- Name: IX_settlement_entries_carryover_to_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_entries_carryover_to_unit_id" ON legacy.settlement_entries USING btree (carryover_to_unit_id);


--
-- Name: IX_settlement_entries_entry_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_entries_entry_date" ON legacy.settlement_entries USING btree (entry_date);


--
-- Name: IX_settlement_entries_payable_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_entries_payable_unit_id" ON legacy.settlement_entries USING btree (payable_unit_id);


--
-- Name: IX_settlement_entries_primary_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_entries_primary_partner_id" ON legacy.settlement_entries USING btree (primary_partner_id);


--
-- Name: IX_settlement_entries_receivable_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_entries_receivable_unit_id" ON legacy.settlement_entries USING btree (receivable_unit_id);


--
-- Name: IX_settlement_entries_replaces_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_entries_replaces_entry_id" ON legacy.settlement_entries USING btree (replaces_entry_id);


--
-- Name: IX_settlement_offset_generations_entry_id_generation_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_settlement_offset_generations_entry_id_generation_number" ON legacy.settlement_offset_generations USING btree (entry_id, generation_number);


--
-- Name: IX_settlement_print_line_specs_revision_id_document_id_line_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_settlement_print_line_specs_revision_id_document_id_line_id" ON legacy.settlement_print_line_specs USING btree (revision_id, document_id, line_id);


--
-- Name: IX_settlement_print_merge_groups_display_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_print_merge_groups_display_item_id" ON legacy.settlement_print_merge_groups USING btree (display_item_id);


--
-- Name: IX_settlement_print_merge_groups_display_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_print_merge_groups_display_partner_id" ON legacy.settlement_print_merge_groups USING btree (display_partner_id);


--
-- Name: IX_settlement_print_merge_groups_revision_id_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_print_merge_groups_revision_id_sort_order" ON legacy.settlement_print_merge_groups USING btree (revision_id, sort_order);


--
-- Name: IX_settlement_print_merge_members_group_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_print_merge_members_group_id" ON legacy.settlement_print_merge_members USING btree (group_id);


--
-- Name: IX_settlement_print_merge_members_group_id_document_id_line_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_settlement_print_merge_members_group_id_document_id_line_id" ON legacy.settlement_print_merge_members USING btree (group_id, document_id, line_id);


--
-- Name: IX_settlement_print_merge_members_source_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_print_merge_members_source_partner_id" ON legacy.settlement_print_merge_members USING btree (source_partner_id);


--
-- Name: IX_settlement_print_merge_members_spec_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_print_merge_members_spec_id" ON legacy.settlement_print_merge_members USING btree (spec_id);


--
-- Name: IX_settlement_unit_document_refs_purchase_document_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_document_refs_purchase_document_id" ON legacy.settlement_unit_document_refs USING btree (purchase_document_id);


--
-- Name: IX_settlement_unit_document_refs_purchase_document_revision_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_document_refs_purchase_document_revision_id" ON legacy.settlement_unit_document_refs USING btree (purchase_document_revision_id);


--
-- Name: IX_settlement_unit_document_refs_revision_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_document_refs_revision_id" ON legacy.settlement_unit_document_refs USING btree (revision_id);


--
-- Name: IX_settlement_unit_document_refs_sales_document_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_document_refs_sales_document_id" ON legacy.settlement_unit_document_refs USING btree (sales_document_id);


--
-- Name: IX_settlement_unit_document_refs_sales_document_revision_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_document_refs_sales_document_revision_id" ON legacy.settlement_unit_document_refs USING btree (sales_document_revision_id);


--
-- Name: IX_settlement_unit_lines_measure_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_lines_measure_unit_id" ON legacy.settlement_unit_lines USING btree (measure_unit_id);


--
-- Name: IX_settlement_unit_lines_revision_id_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_lines_revision_id_sort_order" ON legacy.settlement_unit_lines USING btree (revision_id, sort_order);


--
-- Name: IX_settlement_unit_lines_spec_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_lines_spec_id" ON legacy.settlement_unit_lines USING btree (spec_id);


--
-- Name: IX_settlement_unit_lines_tax_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_lines_tax_category_id" ON legacy.settlement_unit_lines USING btree (tax_category_id);


--
-- Name: IX_settlement_unit_offset_refs_offset_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_offset_refs_offset_entry_id" ON legacy.settlement_unit_offset_refs USING btree (offset_entry_id);


--
-- Name: IX_settlement_unit_offset_refs_revision_id_offset_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_settlement_unit_offset_refs_revision_id_offset_entry_id" ON legacy.settlement_unit_offset_refs USING btree (revision_id, offset_entry_id);


--
-- Name: IX_settlement_unit_revisions_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_revisions_partner_id" ON legacy.settlement_unit_revisions USING btree (partner_id);


--
-- Name: IX_settlement_unit_revisions_unit_id_revision_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_settlement_unit_revisions_unit_id_revision_number" ON legacy.settlement_unit_revisions USING btree (unit_id, revision_number);


--
-- Name: IX_settlement_unit_tax_buckets_revision_id_tax_category_id_rat~; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_settlement_unit_tax_buckets_revision_id_tax_category_id_rat~" ON legacy.settlement_unit_tax_buckets USING btree (revision_id, tax_category_id, rate_percent);


--
-- Name: IX_settlement_unit_tax_buckets_tax_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_settlement_unit_tax_buckets_tax_category_id" ON legacy.settlement_unit_tax_buckets USING btree (tax_category_id);


--
-- Name: IX_settlement_units_unit_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_settlement_units_unit_number" ON legacy.settlement_units USING btree (unit_number);


--
-- Name: IX_specs_item_id_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_specs_item_id_name" ON legacy.specs USING btree (item_id, name);


--
-- Name: IX_specs_item_id_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_specs_item_id_sort_order" ON legacy.specs USING btree (item_id, sort_order);


--
-- Name: IX_stock_thresholds_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_stock_thresholds_item_id" ON legacy.stock_thresholds USING btree (item_id);


--
-- Name: IX_surcharge_types_item_category_id_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_surcharge_types_item_category_id_sort_order" ON legacy.surcharge_types USING btree (item_category_id, sort_order);


--
-- Name: IX_tax_categories_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_tax_categories_name" ON legacy.tax_categories USING btree (name);


--
-- Name: IX_tax_categories_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_tax_categories_sort_order" ON legacy.tax_categories USING btree (sort_order);


--
-- Name: IX_unit_price_exceptions_partner_id_spec_id_effective_from; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_unit_price_exceptions_partner_id_spec_id_effective_from" ON legacy.unit_price_exceptions USING btree (partner_id, spec_id, effective_from);


--
-- Name: IX_unit_price_exceptions_spec_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_unit_price_exceptions_spec_id" ON legacy.unit_price_exceptions USING btree (spec_id);


--
-- Name: IX_units_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IX_units_name" ON legacy.units USING btree (name);


--
-- Name: IX_units_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IX_units_sort_order" ON legacy.units USING btree (sort_order);


--
-- Name: ix_purchase_document_revisions_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_purchase_document_revisions_latest ON legacy.purchase_document_revisions USING btree (document_id) WHERE (is_latest = true);


--
-- Name: ix_sales_document_revisions_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_sales_document_revisions_latest ON legacy.sales_document_revisions USING btree (document_id) WHERE (is_latest = true);


--
-- Name: ix_settlement_allocations_active_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_allocations_active_entry ON legacy.settlement_allocations USING btree (entry_id) WHERE (is_cancelled = false);


--
-- Name: ix_settlement_allocations_active_payable; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_allocations_active_payable ON legacy.settlement_allocations USING btree (payable_unit_id) WHERE ((is_cancelled = false) AND (payable_unit_id IS NOT NULL));


--
-- Name: ix_settlement_allocations_active_receivable; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_allocations_active_receivable ON legacy.settlement_allocations USING btree (receivable_unit_id) WHERE ((is_cancelled = false) AND (receivable_unit_id IS NOT NULL));


--
-- Name: ix_settlement_allocations_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_allocations_entry_id ON legacy.settlement_allocations USING btree (entry_id);


--
-- Name: ix_settlement_allocations_payable_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_allocations_payable_unit_id ON legacy.settlement_allocations USING btree (payable_unit_id);


--
-- Name: ix_settlement_allocations_receivable_unit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_allocations_receivable_unit_id ON legacy.settlement_allocations USING btree (receivable_unit_id);


--
-- Name: ix_settlement_offset_generations_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_settlement_offset_generations_latest ON legacy.settlement_offset_generations USING btree (entry_id) WHERE (is_latest = true);


--
-- Name: ix_settlement_refund_allocations_active_refund; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_refund_allocations_active_refund ON legacy.settlement_refund_allocations USING btree (refund_entry_id) WHERE (is_cancelled = false);


--
-- Name: ix_settlement_refund_allocations_active_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_refund_allocations_active_source ON legacy.settlement_refund_allocations USING btree (source_entry_id) WHERE (is_cancelled = false);


--
-- Name: ix_settlement_refund_allocations_refund_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_refund_allocations_refund_entry_id ON legacy.settlement_refund_allocations USING btree (refund_entry_id);


--
-- Name: ix_settlement_refund_allocations_source_entry_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_settlement_refund_allocations_source_entry_id ON legacy.settlement_refund_allocations USING btree (source_entry_id);


--
-- Name: ix_settlement_unit_revisions_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_settlement_unit_revisions_latest ON legacy.settlement_unit_revisions USING btree (unit_id) WHERE (is_latest = true);


--
-- Name: ix_specs_one_base_per_item; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_specs_one_base_per_item ON legacy.specs USING btree (item_id) WHERE (is_base = true);


--
-- Name: ix_stock_thresholds_item_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_stock_thresholds_item_scope ON legacy.stock_thresholds USING btree (item_id) WHERE (spec_id IS NULL);


--
-- Name: ix_stock_thresholds_spec_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_stock_thresholds_spec_scope ON legacy.stock_thresholds USING btree (spec_id) WHERE (spec_id IS NOT NULL);


--
-- Name: mv_document_daily_totals_date_stream; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX mv_document_daily_totals_date_stream ON legacy.mv_document_daily_totals USING btree (biz_date, stream);


--
-- Name: mv_partner_activity_summaries_partner_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX mv_partner_activity_summaries_partner_id ON legacy.mv_partner_activity_summaries USING btree (partner_id);


--
-- Name: auxiliary_quantity_types FK_auxiliary_quantity_types_item_categories_item_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.auxiliary_quantity_types
    ADD CONSTRAINT "FK_auxiliary_quantity_types_item_categories_item_category_id" FOREIGN KEY (item_category_id) REFERENCES legacy.item_categories(id) ON DELETE RESTRICT;


--
-- Name: auxiliary_quantity_types FK_auxiliary_quantity_types_units_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.auxiliary_quantity_types
    ADD CONSTRAINT "FK_auxiliary_quantity_types_units_unit_id" FOREIGN KEY (unit_id) REFERENCES legacy.units(id) ON DELETE RESTRICT;


--
-- Name: consumption_tax_rates FK_consumption_tax_rates_tax_categories_tax_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.consumption_tax_rates
    ADD CONSTRAINT "FK_consumption_tax_rates_tax_categories_tax_category_id" FOREIGN KEY (tax_category_id) REFERENCES legacy.tax_categories(id) ON DELETE RESTRICT;


--
-- Name: debug_fixture_entities FK_debug_fixture_entities_debug_fixture_batches_batch_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.debug_fixture_entities
    ADD CONSTRAINT "FK_debug_fixture_entities_debug_fixture_batches_batch_id" FOREIGN KEY (batch_id) REFERENCES legacy.debug_fixture_batches(id) ON DELETE CASCADE;


--
-- Name: inventory_adjustment_auxiliaries FK_inventory_adjustment_auxiliaries_auxiliary_quantity_types_a~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.inventory_adjustment_auxiliaries
    ADD CONSTRAINT "FK_inventory_adjustment_auxiliaries_auxiliary_quantity_types_a~" FOREIGN KEY (auxiliary_quantity_type_id) REFERENCES legacy.auxiliary_quantity_types(id) ON DELETE RESTRICT;


--
-- Name: inventory_adjustment_auxiliaries FK_inventory_adjustment_auxiliaries_inventory_adjustments_inve~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.inventory_adjustment_auxiliaries
    ADD CONSTRAINT "FK_inventory_adjustment_auxiliaries_inventory_adjustments_inve~" FOREIGN KEY (inventory_adjustment_id) REFERENCES legacy.inventory_adjustments(id) ON DELETE CASCADE;


--
-- Name: inventory_adjustments FK_inventory_adjustments_partners_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.inventory_adjustments
    ADD CONSTRAINT "FK_inventory_adjustments_partners_partner_id" FOREIGN KEY (partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: inventory_adjustments FK_inventory_adjustments_specs_spec_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.inventory_adjustments
    ADD CONSTRAINT "FK_inventory_adjustments_specs_spec_id" FOREIGN KEY (spec_id) REFERENCES legacy.specs(id) ON DELETE RESTRICT;


--
-- Name: item_categories FK_item_categories_tax_categories_default_tax_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.item_categories
    ADD CONSTRAINT "FK_item_categories_tax_categories_default_tax_category_id" FOREIGN KEY (default_tax_category_id) REFERENCES legacy.tax_categories(id) ON DELETE RESTRICT;


--
-- Name: items FK_items_item_categories_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.items
    ADD CONSTRAINT "FK_items_item_categories_category_id" FOREIGN KEY (category_id) REFERENCES legacy.item_categories(id) ON DELETE RESTRICT;


--
-- Name: items FK_items_units_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.items
    ADD CONSTRAINT "FK_items_units_unit_id" FOREIGN KEY (unit_id) REFERENCES legacy.units(id) ON DELETE RESTRICT;


--
-- Name: purchase_document_revisions FK_purchase_document_revisions_partners_default_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_document_revisions
    ADD CONSTRAINT "FK_purchase_document_revisions_partners_default_partner_id" FOREIGN KEY (default_partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: purchase_document_revisions FK_purchase_document_revisions_purchase_documents_document_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_document_revisions
    ADD CONSTRAINT "FK_purchase_document_revisions_purchase_documents_document_id" FOREIGN KEY (document_id) REFERENCES legacy.purchase_documents(id) ON DELETE RESTRICT;


--
-- Name: purchase_document_revisions FK_purchase_document_revisions_tax_categories_default_tax_cate~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_document_revisions
    ADD CONSTRAINT "FK_purchase_document_revisions_tax_categories_default_tax_cate~" FOREIGN KEY (default_tax_category_id) REFERENCES legacy.tax_categories(id) ON DELETE RESTRICT;


--
-- Name: purchase_documents FK_purchase_documents_settlement_units_current_settlement_unit~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_documents
    ADD CONSTRAINT "FK_purchase_documents_settlement_units_current_settlement_unit~" FOREIGN KEY (current_settlement_unit_id) REFERENCES legacy.settlement_units(id) ON DELETE SET NULL;


--
-- Name: purchase_line_auxiliaries FK_purchase_line_auxiliaries_auxiliary_quantity_types_auxiliar~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_line_auxiliaries
    ADD CONSTRAINT "FK_purchase_line_auxiliaries_auxiliary_quantity_types_auxiliar~" FOREIGN KEY (auxiliary_quantity_type_id) REFERENCES legacy.auxiliary_quantity_types(id) ON DELETE RESTRICT;


--
-- Name: purchase_line_auxiliaries FK_purchase_line_auxiliaries_purchase_lines_line_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_line_auxiliaries
    ADD CONSTRAINT "FK_purchase_line_auxiliaries_purchase_lines_line_id" FOREIGN KEY (line_id) REFERENCES legacy.purchase_lines(id) ON DELETE CASCADE;


--
-- Name: purchase_lines FK_purchase_lines_partners_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_lines
    ADD CONSTRAINT "FK_purchase_lines_partners_partner_id" FOREIGN KEY (partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: purchase_lines FK_purchase_lines_purchase_document_revisions_revision_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_lines
    ADD CONSTRAINT "FK_purchase_lines_purchase_document_revisions_revision_id" FOREIGN KEY (revision_id) REFERENCES legacy.purchase_document_revisions(id) ON DELETE CASCADE;


--
-- Name: purchase_lines FK_purchase_lines_specs_spec_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_lines
    ADD CONSTRAINT "FK_purchase_lines_specs_spec_id" FOREIGN KEY (spec_id) REFERENCES legacy.specs(id) ON DELETE RESTRICT;


--
-- Name: purchase_lines FK_purchase_lines_tax_categories_tax_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_lines
    ADD CONSTRAINT "FK_purchase_lines_tax_categories_tax_category_id" FOREIGN KEY (tax_category_id) REFERENCES legacy.tax_categories(id) ON DELETE RESTRICT;


--
-- Name: purchase_lines FK_purchase_lines_unit_price_exceptions_applied_unit_price_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.purchase_lines
    ADD CONSTRAINT "FK_purchase_lines_unit_price_exceptions_applied_unit_price_id" FOREIGN KEY (applied_unit_price_id) REFERENCES legacy.unit_price_exceptions(id) ON DELETE RESTRICT;


--
-- Name: sales_document_revisions FK_sales_document_revisions_partners_customer_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_document_revisions
    ADD CONSTRAINT "FK_sales_document_revisions_partners_customer_id" FOREIGN KEY (customer_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: sales_document_revisions FK_sales_document_revisions_sales_documents_document_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_document_revisions
    ADD CONSTRAINT "FK_sales_document_revisions_sales_documents_document_id" FOREIGN KEY (document_id) REFERENCES legacy.sales_documents(id) ON DELETE RESTRICT;


--
-- Name: sales_document_revisions FK_sales_document_revisions_tax_categories_default_tax_categor~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_document_revisions
    ADD CONSTRAINT "FK_sales_document_revisions_tax_categories_default_tax_categor~" FOREIGN KEY (default_tax_category_id) REFERENCES legacy.tax_categories(id) ON DELETE RESTRICT;


--
-- Name: sales_documents FK_sales_documents_settlement_units_current_settlement_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_documents
    ADD CONSTRAINT "FK_sales_documents_settlement_units_current_settlement_unit_id" FOREIGN KEY (current_settlement_unit_id) REFERENCES legacy.settlement_units(id) ON DELETE SET NULL;


--
-- Name: sales_line_auxiliaries FK_sales_line_auxiliaries_auxiliary_quantity_types_auxiliary_q~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_line_auxiliaries
    ADD CONSTRAINT "FK_sales_line_auxiliaries_auxiliary_quantity_types_auxiliary_q~" FOREIGN KEY (auxiliary_quantity_type_id) REFERENCES legacy.auxiliary_quantity_types(id) ON DELETE RESTRICT;


--
-- Name: sales_line_auxiliaries FK_sales_line_auxiliaries_sales_lines_line_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_line_auxiliaries
    ADD CONSTRAINT "FK_sales_line_auxiliaries_sales_lines_line_id" FOREIGN KEY (line_id) REFERENCES legacy.sales_lines(id) ON DELETE CASCADE;


--
-- Name: sales_lines FK_sales_lines_partners_source_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_lines
    ADD CONSTRAINT "FK_sales_lines_partners_source_partner_id" FOREIGN KEY (source_partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: sales_lines FK_sales_lines_sales_document_revisions_revision_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_lines
    ADD CONSTRAINT "FK_sales_lines_sales_document_revisions_revision_id" FOREIGN KEY (revision_id) REFERENCES legacy.sales_document_revisions(id) ON DELETE CASCADE;


--
-- Name: sales_lines FK_sales_lines_specs_spec_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_lines
    ADD CONSTRAINT "FK_sales_lines_specs_spec_id" FOREIGN KEY (spec_id) REFERENCES legacy.specs(id) ON DELETE RESTRICT;


--
-- Name: sales_lines FK_sales_lines_surcharge_types_applied_surcharge_type_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_lines
    ADD CONSTRAINT "FK_sales_lines_surcharge_types_applied_surcharge_type_id" FOREIGN KEY (applied_surcharge_type_id) REFERENCES legacy.surcharge_types(id) ON DELETE RESTRICT;


--
-- Name: sales_lines FK_sales_lines_tax_categories_tax_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_lines
    ADD CONSTRAINT "FK_sales_lines_tax_categories_tax_category_id" FOREIGN KEY (tax_category_id) REFERENCES legacy.tax_categories(id) ON DELETE RESTRICT;


--
-- Name: sales_lines FK_sales_lines_unit_price_exceptions_applied_unit_price_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.sales_lines
    ADD CONSTRAINT "FK_sales_lines_unit_price_exceptions_applied_unit_price_id" FOREIGN KEY (applied_unit_price_id) REFERENCES legacy.unit_price_exceptions(id) ON DELETE RESTRICT;


--
-- Name: settlement_allocations FK_settlement_allocations_settlement_entries_entry_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_allocations
    ADD CONSTRAINT "FK_settlement_allocations_settlement_entries_entry_id" FOREIGN KEY (entry_id) REFERENCES legacy.settlement_entries(id) ON DELETE RESTRICT;


--
-- Name: settlement_allocations FK_settlement_allocations_settlement_units_payable_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_allocations
    ADD CONSTRAINT "FK_settlement_allocations_settlement_units_payable_unit_id" FOREIGN KEY (payable_unit_id) REFERENCES legacy.settlement_units(id) ON DELETE RESTRICT;


--
-- Name: settlement_allocations FK_settlement_allocations_settlement_units_receivable_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_allocations
    ADD CONSTRAINT "FK_settlement_allocations_settlement_units_receivable_unit_id" FOREIGN KEY (receivable_unit_id) REFERENCES legacy.settlement_units(id) ON DELETE RESTRICT;


--
-- Name: settlement_entries FK_settlement_entries_partners_primary_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_entries
    ADD CONSTRAINT "FK_settlement_entries_partners_primary_partner_id" FOREIGN KEY (primary_partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: settlement_entries FK_settlement_entries_settlement_entries_replaces_entry_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_entries
    ADD CONSTRAINT "FK_settlement_entries_settlement_entries_replaces_entry_id" FOREIGN KEY (replaces_entry_id) REFERENCES legacy.settlement_entries(id) ON DELETE RESTRICT;


--
-- Name: settlement_entries FK_settlement_entries_settlement_units_carryover_from_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_entries
    ADD CONSTRAINT "FK_settlement_entries_settlement_units_carryover_from_unit_id" FOREIGN KEY (carryover_from_unit_id) REFERENCES legacy.settlement_units(id) ON DELETE RESTRICT;


--
-- Name: settlement_entries FK_settlement_entries_settlement_units_carryover_to_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_entries
    ADD CONSTRAINT "FK_settlement_entries_settlement_units_carryover_to_unit_id" FOREIGN KEY (carryover_to_unit_id) REFERENCES legacy.settlement_units(id) ON DELETE RESTRICT;


--
-- Name: settlement_entries FK_settlement_entries_settlement_units_payable_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_entries
    ADD CONSTRAINT "FK_settlement_entries_settlement_units_payable_unit_id" FOREIGN KEY (payable_unit_id) REFERENCES legacy.settlement_units(id) ON DELETE RESTRICT;


--
-- Name: settlement_entries FK_settlement_entries_settlement_units_receivable_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_entries
    ADD CONSTRAINT "FK_settlement_entries_settlement_units_receivable_unit_id" FOREIGN KEY (receivable_unit_id) REFERENCES legacy.settlement_units(id) ON DELETE RESTRICT;


--
-- Name: settlement_offset_generations FK_settlement_offset_generations_settlement_entries_entry_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_offset_generations
    ADD CONSTRAINT "FK_settlement_offset_generations_settlement_entries_entry_id" FOREIGN KEY (entry_id) REFERENCES legacy.settlement_entries(id) ON DELETE RESTRICT;


--
-- Name: settlement_print_line_specs FK_settlement_print_line_specs_settlement_unit_revisions_revis~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_line_specs
    ADD CONSTRAINT "FK_settlement_print_line_specs_settlement_unit_revisions_revis~" FOREIGN KEY (revision_id) REFERENCES legacy.settlement_unit_revisions(id) ON DELETE CASCADE;


--
-- Name: settlement_print_merge_groups FK_settlement_print_merge_groups_items_display_item_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_merge_groups
    ADD CONSTRAINT "FK_settlement_print_merge_groups_items_display_item_id" FOREIGN KEY (display_item_id) REFERENCES legacy.items(id) ON DELETE RESTRICT;


--
-- Name: settlement_print_merge_groups FK_settlement_print_merge_groups_partners_display_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_merge_groups
    ADD CONSTRAINT "FK_settlement_print_merge_groups_partners_display_partner_id" FOREIGN KEY (display_partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: settlement_print_merge_groups FK_settlement_print_merge_groups_settlement_unit_revisions_rev~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_merge_groups
    ADD CONSTRAINT "FK_settlement_print_merge_groups_settlement_unit_revisions_rev~" FOREIGN KEY (revision_id) REFERENCES legacy.settlement_unit_revisions(id) ON DELETE CASCADE;


--
-- Name: settlement_print_merge_members FK_settlement_print_merge_members_partners_source_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_merge_members
    ADD CONSTRAINT "FK_settlement_print_merge_members_partners_source_partner_id" FOREIGN KEY (source_partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: settlement_print_merge_members FK_settlement_print_merge_members_settlement_print_merge_group~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_merge_members
    ADD CONSTRAINT "FK_settlement_print_merge_members_settlement_print_merge_group~" FOREIGN KEY (group_id) REFERENCES legacy.settlement_print_merge_groups(id) ON DELETE CASCADE;


--
-- Name: settlement_print_merge_members FK_settlement_print_merge_members_specs_spec_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_print_merge_members
    ADD CONSTRAINT "FK_settlement_print_merge_members_specs_spec_id" FOREIGN KEY (spec_id) REFERENCES legacy.specs(id) ON DELETE RESTRICT;


--
-- Name: settlement_refund_allocations FK_settlement_refund_allocations_settlement_entries_refund_ent~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_refund_allocations
    ADD CONSTRAINT "FK_settlement_refund_allocations_settlement_entries_refund_ent~" FOREIGN KEY (refund_entry_id) REFERENCES legacy.settlement_entries(id) ON DELETE RESTRICT;


--
-- Name: settlement_refund_allocations FK_settlement_refund_allocations_settlement_entries_source_ent~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_refund_allocations
    ADD CONSTRAINT "FK_settlement_refund_allocations_settlement_entries_source_ent~" FOREIGN KEY (source_entry_id) REFERENCES legacy.settlement_entries(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_document_refs FK_settlement_unit_document_refs_purchase_document_revisions_p~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_document_refs
    ADD CONSTRAINT "FK_settlement_unit_document_refs_purchase_document_revisions_p~" FOREIGN KEY (purchase_document_revision_id) REFERENCES legacy.purchase_document_revisions(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_document_refs FK_settlement_unit_document_refs_purchase_documents_purchase_d~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_document_refs
    ADD CONSTRAINT "FK_settlement_unit_document_refs_purchase_documents_purchase_d~" FOREIGN KEY (purchase_document_id) REFERENCES legacy.purchase_documents(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_document_refs FK_settlement_unit_document_refs_sales_document_revisions_sale~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_document_refs
    ADD CONSTRAINT "FK_settlement_unit_document_refs_sales_document_revisions_sale~" FOREIGN KEY (sales_document_revision_id) REFERENCES legacy.sales_document_revisions(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_document_refs FK_settlement_unit_document_refs_sales_documents_sales_documen~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_document_refs
    ADD CONSTRAINT "FK_settlement_unit_document_refs_sales_documents_sales_documen~" FOREIGN KEY (sales_document_id) REFERENCES legacy.sales_documents(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_document_refs FK_settlement_unit_document_refs_settlement_unit_revisions_rev~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_document_refs
    ADD CONSTRAINT "FK_settlement_unit_document_refs_settlement_unit_revisions_rev~" FOREIGN KEY (revision_id) REFERENCES legacy.settlement_unit_revisions(id) ON DELETE CASCADE;


--
-- Name: settlement_unit_lines FK_settlement_unit_lines_settlement_unit_revisions_revision_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_lines
    ADD CONSTRAINT "FK_settlement_unit_lines_settlement_unit_revisions_revision_id" FOREIGN KEY (revision_id) REFERENCES legacy.settlement_unit_revisions(id) ON DELETE CASCADE;


--
-- Name: settlement_unit_lines FK_settlement_unit_lines_specs_spec_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_lines
    ADD CONSTRAINT "FK_settlement_unit_lines_specs_spec_id" FOREIGN KEY (spec_id) REFERENCES legacy.specs(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_lines FK_settlement_unit_lines_tax_categories_tax_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_lines
    ADD CONSTRAINT "FK_settlement_unit_lines_tax_categories_tax_category_id" FOREIGN KEY (tax_category_id) REFERENCES legacy.tax_categories(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_lines FK_settlement_unit_lines_units_measure_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_lines
    ADD CONSTRAINT "FK_settlement_unit_lines_units_measure_unit_id" FOREIGN KEY (measure_unit_id) REFERENCES legacy.units(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_offset_refs FK_settlement_unit_offset_refs_settlement_entries_offset_entry~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_offset_refs
    ADD CONSTRAINT "FK_settlement_unit_offset_refs_settlement_entries_offset_entry~" FOREIGN KEY (offset_entry_id) REFERENCES legacy.settlement_entries(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_offset_refs FK_settlement_unit_offset_refs_settlement_unit_revisions_revis~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_offset_refs
    ADD CONSTRAINT "FK_settlement_unit_offset_refs_settlement_unit_revisions_revis~" FOREIGN KEY (revision_id) REFERENCES legacy.settlement_unit_revisions(id) ON DELETE CASCADE;


--
-- Name: settlement_unit_revisions FK_settlement_unit_revisions_partners_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_revisions
    ADD CONSTRAINT "FK_settlement_unit_revisions_partners_partner_id" FOREIGN KEY (partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_revisions FK_settlement_unit_revisions_settlement_units_unit_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_revisions
    ADD CONSTRAINT "FK_settlement_unit_revisions_settlement_units_unit_id" FOREIGN KEY (unit_id) REFERENCES legacy.settlement_units(id) ON DELETE RESTRICT;


--
-- Name: settlement_unit_tax_buckets FK_settlement_unit_tax_buckets_settlement_unit_revisions_revis~; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_tax_buckets
    ADD CONSTRAINT "FK_settlement_unit_tax_buckets_settlement_unit_revisions_revis~" FOREIGN KEY (revision_id) REFERENCES legacy.settlement_unit_revisions(id) ON DELETE CASCADE;


--
-- Name: settlement_unit_tax_buckets FK_settlement_unit_tax_buckets_tax_categories_tax_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.settlement_unit_tax_buckets
    ADD CONSTRAINT "FK_settlement_unit_tax_buckets_tax_categories_tax_category_id" FOREIGN KEY (tax_category_id) REFERENCES legacy.tax_categories(id) ON DELETE RESTRICT;


--
-- Name: specs FK_specs_items_item_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.specs
    ADD CONSTRAINT "FK_specs_items_item_id" FOREIGN KEY (item_id) REFERENCES legacy.items(id) ON DELETE RESTRICT;


--
-- Name: stock_thresholds FK_stock_thresholds_items_item_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.stock_thresholds
    ADD CONSTRAINT "FK_stock_thresholds_items_item_id" FOREIGN KEY (item_id) REFERENCES legacy.items(id) ON DELETE RESTRICT;


--
-- Name: stock_thresholds FK_stock_thresholds_specs_spec_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.stock_thresholds
    ADD CONSTRAINT "FK_stock_thresholds_specs_spec_id" FOREIGN KEY (spec_id) REFERENCES legacy.specs(id) ON DELETE RESTRICT;


--
-- Name: surcharge_types FK_surcharge_types_item_categories_item_category_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.surcharge_types
    ADD CONSTRAINT "FK_surcharge_types_item_categories_item_category_id" FOREIGN KEY (item_category_id) REFERENCES legacy.item_categories(id) ON DELETE RESTRICT;


--
-- Name: unit_price_exceptions FK_unit_price_exceptions_partners_partner_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.unit_price_exceptions
    ADD CONSTRAINT "FK_unit_price_exceptions_partners_partner_id" FOREIGN KEY (partner_id) REFERENCES legacy.partners(id) ON DELETE RESTRICT;


--
-- Name: unit_price_exceptions FK_unit_price_exceptions_specs_spec_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY legacy.unit_price_exceptions
    ADD CONSTRAINT "FK_unit_price_exceptions_specs_spec_id" FOREIGN KEY (spec_id) REFERENCES legacy.specs(id) ON DELETE RESTRICT;


--
-- Name: __EFMigrationsHistory; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy."__EFMigrationsHistory" ENABLE ROW LEVEL SECURITY;

--
-- Name: app_environment; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.app_environment ENABLE ROW LEVEL SECURITY;

--
-- Name: auxiliary_quantity_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.auxiliary_quantity_types ENABLE ROW LEVEL SECURITY;

--
-- Name: backup_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.backup_history ENABLE ROW LEVEL SECURITY;

--
-- Name: company_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.company_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: consumption_tax_rates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.consumption_tax_rates ENABLE ROW LEVEL SECURITY;

--
-- Name: debug_fixture_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.debug_fixture_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: debug_fixture_entities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.debug_fixture_entities ENABLE ROW LEVEL SECURITY;

--
-- Name: edit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.edit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: edit_presences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.edit_presences ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_adjustment_auxiliaries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.inventory_adjustment_auxiliaries ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_adjustments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.inventory_adjustments ENABLE ROW LEVEL SECURITY;

--
-- Name: item_categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.item_categories ENABLE ROW LEVEL SECURITY;

--
-- Name: items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.items ENABLE ROW LEVEL SECURITY;

--
-- Name: number_sequences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.number_sequences ENABLE ROW LEVEL SECURITY;

--
-- Name: partners; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.partners ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_document_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.purchase_document_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.purchase_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_line_auxiliaries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.purchase_line_auxiliaries ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.purchase_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: rounding_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.rounding_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_document_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.sales_document_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.sales_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_line_auxiliaries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.sales_line_auxiliaries ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.sales_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_offset_generations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_offset_generations ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_print_line_specs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_print_line_specs ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_print_merge_groups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_print_merge_groups ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_print_merge_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_print_merge_members ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_refund_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_refund_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_unit_document_refs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_unit_document_refs ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_unit_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_unit_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_unit_offset_refs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_unit_offset_refs ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_unit_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_unit_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_unit_tax_buckets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_unit_tax_buckets ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_units; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.settlement_units ENABLE ROW LEVEL SECURITY;

--
-- Name: specs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.specs ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_thresholds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.stock_thresholds ENABLE ROW LEVEL SECURITY;

--
-- Name: surcharge_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.surcharge_types ENABLE ROW LEVEL SECURITY;

--
-- Name: tax_categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.tax_categories ENABLE ROW LEVEL SECURITY;

--
-- Name: unit_price_exceptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.unit_price_exceptions ENABLE ROW LEVEL SECURITY;

--
-- Name: units; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE legacy.units ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--



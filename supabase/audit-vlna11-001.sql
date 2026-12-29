-- ============================================================
-- AUDIT-VLNA11-001 — opravy z veľkého auditu (december 2026)
--
--  1  BANKA (Fio): krátky čas čakania na odpoveď (5 s) → 25 s; okno 10 → 30 dní,
--     aby sa po dlhšom výpadku dopárovali aj staršie platby; nečitateľná odpoveď
--     banky už nezablokuje ďalšie kontroly; upozornenie rozlišuje výpadok banky
--     a neplatný kľúč; do stavu systému sa nezapisuje 1 440 riadkov denne.
--  2  PLATBY: platba na zrušenú / už zaplatenú objednávku, nižšia alebo vyššia
--     suma a platba s neznámym VS doteraz ticho zapadli → e-mail personálu.
--     Viac čiastočných platieb sa sčíta.
--  3  PRIPOMIENKA USG počas výpadku banky netvrdí „platba nedorazila";
--     obsahuje miesto ambulancie a kontakt.
--  4  Neskoro spárovaná platba nepotvrdzuje pacientovi termín, ktorý už bol.
--  5  CT: po opakovanom presune sa pacientovi pri zamietnutí hlásil zlý dátum;
--     pri žiadosti, o ktorej pacient nevedel, mu prišlo zrušenie.
--  6  SMS kódy: jedno pripojenie nemôže minúť celý denný strop.
--  7  CT heslo pre lekárov: limit počíta len nesprávne pokusy (nemocnica má
--     jednu spoločnú adresu, takže 11. správne prihlásenie by neprešlo).
--  8  Dôvod a dotazník nepotvrdenej objednávky sa mažú do 7 dní, nie na druhý
--     deň; ad-hoc platby sa mažú po 90 dňoch (doteraz nikdy).
--  9  FAKTÚRY: „vystaviť chýbajúce" zahŕňa ad-hoc platby; zlyhanie faktúry sa
--     hlási; sumy od 1 000 € sa nevypíšu ako „####"; obnovenie zaplatenej
--     zrušenej objednávky upozorní na dobropis.
-- 10  PRESUN termínu zamkne objednávku (súbeh so zrušením).
-- 11  SMS o meškaní nejde pacientom, ktorí už sú dávno po vyšetrení.
-- 12  Rozdiely ostrej oproti repozitáru: USG najskôr na nasledujúci deň,
--     „Som tu" pozná aj angiologickú ambulanciu, zoznam personálu vyžaduje MFA.
-- 13  Personál nemôže vložiť objednávku mimo kontrolovaných funkcií.
-- 14  Vrátenie omylom uzavretej USG objednávky nepošle pacientovi znova potvrdenie.
-- 15  system_status(): stručný stav systému pre úvodný prehľad správy.
--
-- Idempotentné. Spúšťať v projekte „USG objednavanie", po zabezpecenie-002.
-- ============================================================

do $$
begin
  if to_regprocedure('public.fio_poll_guarded()') is null or to_regclass('public.ct_doctor_auth') is null
     or to_regclass('public.angio_questionnaires') is null then
    raise exception 'AUDIT-VLNA11-001: chýbajú predchádzajúce skripty (ste v projekte „USG objednavanie"?).';
  end if;
end $$;

-- pomôcka: úprava existujúcej funkcie na mieste (raz — podľa značky v tele)
create or replace function pg_temp.av11_patch(p_fn text, p_old text, p_new text, p_marker text)
returns void language plpgsql as $f$
declare r record; v_def text; n int := 0;
begin
  for r in select p.oid, p.prosrc from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = p_fn loop
    n := n + 1;
    if strpos(r.prosrc, p_marker) > 0 then continue; end if;
    v_def := replace(pg_get_functiondef(r.oid), chr(13), '');
    if strpos(v_def, p_old) = 0 then
      raise exception 'AUDIT-VLNA11-001: vo funkcii % sa nenašlo miesto na úpravu (%).', p_fn, p_marker;
    end if;
    execute replace(v_def, p_old, p_new);
  end loop;
  if n = 0 then raise exception 'AUDIT-VLNA11-001: funkcia % neexistuje.', p_fn; end if;
end $f$;

-- ------------------------------------------------------------
-- 1. banka: dopyt, odpoveď, stav
-- ------------------------------------------------------------
create index if not exists health_events_source_at_idx on health_events (source, at desc);

-- rovnaký stav banky sa zapíše najviac raz za 14 minút
create or replace function fio_health(p_ok boolean, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from health_events h where h.source = 'fio' and h.ok = p_ok
             and h.detail = left(p_detail, 500) and h.at > now() - interval '14 minutes') then return; end if;
  perform health_event('fio', p_ok, p_detail);
end $$;
revoke all on function fio_health(boolean, text) from public, anon, authenticated;

-- banka v posledných 6 hodinách odpovedala → stav platieb v systéme je aktuálny
create or replace function fio_fresh()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from health_events h where h.source = 'fio' and h.ok and h.at > now() - interval '6 hours');
$$;
revoke all on function fio_fresh() from public, anon, authenticated;

create or replace function eur(p numeric)
returns text language sql immutable set search_path = public as $$
  select replace(to_char(coalesce(p, 0), 'FM999990D00'), '.', ',') || ' €';
$$;
revoke all on function eur(numeric) from public, anon, authenticated;

-- upozornenie personálu na platbu, ktorú treba riešiť ručne (raz na pohyb)
create or replace function fio_payment_alert(p_txid text, p_subject text, p_text text, p_vs text, p_amount numeric, p_cur text, p_order text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform health_event('platba-preverit', false, left(p_subject || ' · VS ' || coalesce(p_vs, '') || ' · ' || eur(p_amount), 400));
  perform staff_alert('platba-' || md5(p_txid), 'Platby: ' || p_subject || ' (VS ' || coalesce(nullif(p_vs, ''), 'bez VS') || ')',
    '<h2 style="color:#003d7c;font-size:18px">Platbu treba preveriť</h2><p>' || html_escape(p_text) || '</p>'
    || '<table style="border-collapse:collapse;font-size:14px">'
    || '<tr><td style="padding:3px 12px 3px 0;color:#5B6977">Prijatá suma</td><td><b>' || eur(p_amount)
    || case when coalesce(p_cur, '') not in ('', 'EUR') then ' — pozor, mena ' || html_escape(p_cur) else '' end || '</b></td></tr>'
    || '<tr><td style="padding:3px 12px 3px 0;color:#5B6977">Variabilný symbol</td><td>' || html_escape(coalesce(nullif(p_vs, ''), '—')) || '</td></tr>'
    || case when coalesce(p_order, '') <> '' then '<tr><td style="padding:3px 12px 3px 0;color:#5B6977">Objednávka</td><td>' || html_escape(p_order) || '</td></tr>' else '' end
    || '</table>');
end $$;
revoke all on function fio_payment_alert(text, text, text, text, numeric, text, text) from public, anon, authenticated;

create or replace function fio_process_request(p_request_id bigint, p_requested_at timestamptz)
returns integer
language plpgsql security definer set search_path = public as $function$
-- audit-vlna11
declare
  tx       jsonb;
  v_json   jsonb;
  v_cnt    int := 0;
  v_txid   text;
  v_amt    numeric;
  v_cur    text;
  v_vs     text;
  v_msg    text;
  v_acct   text;
  v_order  orders%rowtype;
  v_adhoc  adhoc_payments%rowtype;
  v_status int;
  v_body   text;
  v_err    text;
  v_found  boolean;
  v_sum    numeric;
  v_past   boolean;
begin
  perform set_config('app.paid_change', '1', true);

  select r.status_code, r.content, r.error_msg into v_status, v_body, v_err
  from net._http_response r where r.id = p_request_id;
  v_found := found;

  if not v_found then
    if p_requested_at < now() - interval '1 hour' then
      perform fio_health(false, 'bez odpovede');
      update fio_requests set processed = true where request_id = p_request_id;
    end if;
    return 0;
  end if;
  update fio_requests set processed = true where request_id = p_request_id;
  if v_status is null then
    perform fio_health(false, case when coalesce(v_err, '') ilike '%timeout%' then 'bez odpovede (vypršal čas)' else 'spojenie zlyhalo' end);
    return 0;
  end if;
  if v_status <> 200 then
    perform fio_health(false, 'HTTP ' || v_status);
    return 0;
  end if;
  begin
    v_json := v_body::jsonb;
  exception when others then
    perform fio_health(false, 'odpoveď banky sa nedá prečítať');
    return 0;
  end;
  if v_json is null or v_json -> 'accountStatement' is null then
    perform fio_health(false, 'odpoveď banky sa nedá prečítať');
    return 0;
  end if;
  perform fio_health(true, 'odpoveď 200');

  for tx in
    select * from jsonb_array_elements(
      case when jsonb_typeof(v_json #> '{accountStatement,transactionList,transaction}') = 'array'
        then v_json #> '{accountStatement,transactionList,transaction}' else '[]'::jsonb end)
  loop
    v_txid := tx #>> '{column22,value}';
    v_amt  := nullif(tx #>> '{column1,value}', '')::numeric;
    v_cur  := upper(btrim(coalesce(tx #>> '{column14,value}', '')));
    v_vs   := btrim(coalesce(tx #>> '{column5,value}', ''));
    v_msg  := coalesce(tx #>> '{column16,value}', '');
    v_acct := coalesce(tx #>> '{column2,value}', '');

    if v_txid is null or v_amt is null or v_amt <= 0 then
      continue;
    end if;

    begin
      insert into fio_payments (tx_id, vs, amount, currency, counter_account, message)
      values (v_txid, v_vs, v_amt, v_cur, v_acct, left(v_msg, 200));
    exception when unique_violation then
      continue;
    end;

    -- 1) USG objednávka (VS je unikátny); platná má prednosť pred zrušenou
    select * into v_order from orders o
    where o.variable_symbol = v_vs and o.variable_symbol <> ''
    order by (o.status = 'rejected'), o.created_at desc limit 1
    for update;

    if found then
      update fio_payments set matched_order_id = v_order.id where tx_id = v_txid;
      if v_cur not in ('', 'EUR') then
        update fio_payments set note = 'iná mena (' || v_cur || ') — preveriť ručne' where tx_id = v_txid;
        perform fio_payment_alert(v_txid, 'platba v inej mene', 'Prišla platba v inej mene než EUR. Objednávka sa automaticky neoznačila ako zaplatená.', v_vs, v_amt, v_cur, v_order.id);
        continue;
      end if;
      if v_order.status = 'rejected' then
        update fio_payments set note = 'objednávka je zrušená — vrátiť platbu' where tx_id = v_txid;
        perform fio_payment_alert(v_txid, 'platba na zrušenú objednávku', 'Prišla platba k objednávke USG, ktorá je zrušená. Sumu treba pacientovi vrátiť na účet, z ktorého prišla.', v_vs, v_amt, v_cur, v_order.id);
        continue;
      end if;
      if v_order.paid then
        update fio_payments set note = 'objednávka už bola zaplatená' where tx_id = v_txid;
        perform fio_payment_alert(v_txid, 'platba navyše', 'Prišla ďalšia platba k objednávke USG, ktorá už je zaplatená. Preverte, či ju netreba vrátiť.', v_vs, v_amt, v_cur, v_order.id);
        continue;
      end if;
      select coalesce(sum(p.amount), 0) into v_sum from fio_payments p
        where p.matched_order_id = v_order.id and p.currency in ('', 'EUR');
      if v_sum + 0.005 < v_order.price then
        update fio_payments set note = 'nižšia suma (spolu ' || v_sum || ' z ' || v_order.price || ' €) — preveriť ručne' where tx_id = v_txid;
        perform fio_payment_alert(v_txid, 'nižšia suma, než je cena', 'Na objednávku USG prišlo spolu ' || eur(v_sum) || ' z ceny ' || eur(v_order.price) || '. Objednávka sa neoznačila ako zaplatená; keď pacient doplatí zvyšok, spáruje sa sama.', v_vs, v_amt, v_cur, v_order.id);
        continue;
      end if;
      -- termín, ktorý už bol, sa len označí ako zaplatený (pacientovi nejde „termín potvrdený")
      v_past := (v_order.slot_date + v_order.slot_time) at time zone 'Europe/Bratislava' < now();
      update orders set paid = true, paid_at = now(),
        status = case when status = 'new' and not v_past then 'confirmed' else status end
      where id = v_order.id;
      update fio_payments set note = case when v_sum > v_order.price + 0.005
          then 'spárované automaticky — vyššia suma (' || v_sum || ' z ' || v_order.price || ' €), preveriť' else 'spárované automaticky' end
      where tx_id = v_txid;
      if v_sum > v_order.price + 0.005 then
        perform fio_payment_alert(v_txid, 'vyššia suma, než je cena', 'Na objednávku USG prišlo spolu ' || eur(v_sum) || ', cena je ' || eur(v_order.price) || '. Objednávka je označená ako zaplatená; rozdiel ' || eur(v_sum - v_order.price) || ' treba vrátiť.', v_vs, v_amt, v_cur, v_order.id);
      end if;
      v_cnt := v_cnt + 1;
      continue;
    end if;

    -- 2) ad-hoc platba
    select * into v_adhoc from adhoc_payments a
    where a.variable_symbol = v_vs and a.variable_symbol <> ''
    order by a.created_at desc limit 1
    for update;

    if found then
      update fio_payments set matched_order_id = v_adhoc.id where tx_id = v_txid;
      if v_cur not in ('', 'EUR') then
        update fio_payments set note = 'iná mena (' || v_cur || ') — preveriť ručne' where tx_id = v_txid;
        perform fio_payment_alert(v_txid, 'platba v inej mene', 'Prišla ad-hoc platba v inej mene než EUR. Automaticky sa neoznačila ako zaplatená.', v_vs, v_amt, v_cur, v_adhoc.id);
        continue;
      end if;
      if v_adhoc.paid then
        update fio_payments set note = 'ad-hoc platba už bola zaplatená' where tx_id = v_txid;
        perform fio_payment_alert(v_txid, 'platba navyše', 'Prišla ďalšia platba k ad-hoc platbe, ktorá už je zaplatená. Preverte, či ju netreba vrátiť.', v_vs, v_amt, v_cur, v_adhoc.id);
        continue;
      end if;
      select coalesce(sum(p.amount), 0) into v_sum from fio_payments p
        where p.matched_order_id = v_adhoc.id and p.currency in ('', 'EUR');
      if v_sum + 0.005 < v_adhoc.amount then
        update fio_payments set note = 'nižšia suma (spolu ' || v_sum || ' z ' || v_adhoc.amount || ' €) — preveriť ručne' where tx_id = v_txid;
        perform fio_payment_alert(v_txid, 'nižšia suma, než bola vyžiadaná', 'Na ad-hoc platbu prišlo spolu ' || eur(v_sum) || ' z ' || eur(v_adhoc.amount) || '. Keď platiteľ doplatí zvyšok, spáruje sa sama.', v_vs, v_amt, v_cur, v_adhoc.id);
        continue;
      end if;
      update adhoc_payments set paid = true, paid_at = now() where id = v_adhoc.id;
      update fio_payments set note = 'ad-hoc spárované automaticky' || case when v_sum > v_adhoc.amount + 0.005 then ' — vyššia suma, preveriť' else '' end where tx_id = v_txid;
      if v_sum > v_adhoc.amount + 0.005 then
        perform fio_payment_alert(v_txid, 'vyššia suma, než bola vyžiadaná', 'Na ad-hoc platbu prišlo spolu ' || eur(v_sum) || ', vyžiadaných bolo ' || eur(v_adhoc.amount) || '. Rozdiel treba vrátiť.', v_vs, v_amt, v_cur, v_adhoc.id);
      end if;
      v_cnt := v_cnt + 1;
      continue;
    end if;

    update fio_payments set note = 'nespárované — objednávka s týmto VS neexistuje' where tx_id = v_txid;
    perform health_event('fio-nesparovane', false, 'VS ' || v_vs || ' · ' || v_amt || ' ' || coalesce(nullif(v_cur, ''), 'EUR'));
    perform fio_payment_alert(v_txid, 'platbu sa nepodarilo priradiť', 'Na účet prišla platba, ku ktorej v systéme nie je objednávka s týmto variabilným symbolom (pacient ho mohol zadať zle alebo je objednávka už vymazaná).', v_vs, v_amt, v_cur, '');
  end loop;

  return v_cnt;
end $function$;
revoke all on function fio_process_request(bigint, timestamptz) from public, anon, authenticated;

create or replace function fio_poll()
returns integer
language plpgsql security definer set search_path = public as $function$
-- audit-vlna11: odpoveď sa spracuje pri ďalšej kontrole (o minútu); 30 dní dozadu
declare
  v_token text := app_secret('fio_token');
  r      record;
  v_req  bigint;
  v_cnt  int := 0;
begin
  if v_token like 'SEM\_%' then
    return 0;
  end if;

  for r in select fr.request_id, fr.requested_at from fio_requests fr where not fr.processed order by fr.requested_at loop
    begin
      v_cnt := v_cnt + fio_process_request(r.request_id, r.requested_at);
    exception when others then
      -- jedna chybná odpoveď nesmie zastaviť ďalšie kontroly; platby sa načítajú znova pri ďalšej
      update fio_requests set processed = true where request_id = r.request_id;
      perform health_event('trigger:fio-parovanie', false, left(replace(sqlerrm, v_token, '***'), 300));
    end;
  end loop;

  select net.http_get(url := 'https://fioapi.fio.cz/v1/rest/periods/' || v_token || '/'
      || to_char(current_date - 30 /* audit-vlna10:fio10 audit-vlna11:fio30 */, 'YYYY-MM-DD') || '/'
      || to_char(current_date, 'YYYY-MM-DD') || '/transactions.json',
      timeout_milliseconds := 25000)
  into v_req;
  insert into fio_requests (request_id) values (v_req);

  delete from fio_payments where received_at < now() - interval '90 days';
  delete from fio_requests where requested_at < now() - interval '7 days';

  return v_cnt;
end $function$;
revoke all on function fio_poll() from public, anon, authenticated;

create or replace function fio_status_text(p_detail text)
returns text language sql immutable set search_path = public as $$
  select case
    when p_detail in ('HTTP 500', 'HTTP 404', 'HTTP 401', 'HTTP 403') then 'Banka odpovedá, ale odmieta náš prístupový kľúč (token) — je neplatný alebo vypršaný. V internetbankingu Fio (Nastavenia → API) vytvorte nový, právo „iba sledovať", a uložte ho v Supabase (Vault → fio_token).'
    when p_detail = 'HTTP 422' then 'Banka čaká na potvrdenie prístupu k starším pohybom: prihláste sa do internetbankingu Fio (Nastavenia → API) a potvrďte čakajúci pokyn.'
    when p_detail = 'HTTP 409' then 'Banka hlási príliš časté dopyty. Upraví sa to samo.'
    else 'Server banky neodpovedá (výpadok na strane banky). Kým neodpovie, nedá sa ani zistiť, či je prístupový kľúč (token) platný.' end;
$$;
revoke all on function fio_status_text(text) from public, anon, authenticated;

create or replace function fio_diag()
returns text
language plpgsql security definer set search_path = public as $function$
-- audit-vlna11: číta výsledok pravidelnej kontroly (dopyt odoslaný v tej istej transakcii by odpoveď nikdy nevidel)
declare v_ok timestamptz; v_bad timestamptz; v_det text;
begin
  if app_secret('fio_token') like 'SEM\_%' then return 'Token do Fio banky nie je nastavený (Supabase → Vault → fio_token).'; end if;
  select max(at) into v_ok from health_events where source = 'fio' and ok;
  select at, detail into v_bad, v_det from health_events where source = 'fio' and not ok order by at desc limit 1;
  if v_ok is not null and (v_bad is null or v_ok >= v_bad) and v_ok > now() - interval '1 hour' then
    return '✓ Banka odpovedá, token je platný. Posledná úspešná odpoveď: ' || to_char(v_ok at time zone 'Europe/Bratislava', 'DD.MM.YYYY HH24:MI') || '.';
  end if;
  if v_ok is null and v_bad is null then return 'Banka ešte nebola skontrolovaná — skúste to o 2 minúty.'; end if;
  return 'Banka neodpovedá v poriadku. Posledná úspešná odpoveď: ' || coalesce(to_char(v_ok at time zone 'Europe/Bratislava', 'DD.MM.YYYY HH24:MI'), 'žiadna')
    || '. Posledná chyba: ' || coalesce(v_det, '—') || '. ' || fio_status_text(coalesce(v_det, ''));
end $function$;
revoke all on function fio_diag() from public, anon, authenticated;

-- hodinová kontrola: rozlíšiť výpadok a neplatný kľúč, ten istý výpadok hlásiť najviac raz za 3 dni
do $do$
declare v_def text; v_new text;
begin
  v_def := replace(pg_get_functiondef('public.system_http_watch()'::regprocedure), chr(13), '');
  if strpos(v_def, 'audit-vlna11:vypadok') = 0 then
    v_new := replace(v_def, 'perform staff_alert(''banka'',',
      'if not exists (select 1 from health_events a where a.source = ''alert:banka'' and a.at > v_last and a.at > now() - interval ''3 days'') then -- audit-vlna11:vypadok
        perform staff_alert(''banka'',');
    v_new := regexp_replace(v_new,
      '\|\| ''<p>Najčastejšia príčina je vypršaný.*?dopárujú samy\.</p>''\);',
      E'|| ''<p>'' || html_escape(fio_status_text(coalesce((select h.detail from health_events h where h.source = ''fio'' and not h.ok order by h.at desc limit 1), ''''))) || ''</p>''\n          || ''<p>Po obnovení spojenia sa platby za posledných 30 dní dopárujú samy.</p>'');\n        end if;');
    if strpos(v_new, 'fio_status_text') = 0 or strpos(v_new, 'audit-vlna11:vypadok') = 0 then
      raise exception 'AUDIT-VLNA11-001: v system_http_watch sa nenašlo upozornenie banky.';
    end if;
    execute v_new;
  end if;
end $do$;

-- ------------------------------------------------------------
-- 2. zrušenie objednávky, na ktorú prišli peniaze (aj čiastočné)
-- ------------------------------------------------------------
do $do$
declare v_def text; v_new text;
begin
  v_def := replace(pg_get_functiondef('public.usg_refund_notice()'::regprocedure), chr(13), '');
  if strpos(v_def, 'audit-vlna11:prijate') = 0 then
    v_new := replace(v_def, 'v_price text;', 'v_price text; v_got numeric;');
    v_new := replace(v_new,
      'if not (OLD.status <> ''rejected'' and NEW.status = ''rejected'' and NEW.paid and coalesce(NEW.price, 0) > 0) then',
      '-- audit-vlna11:prijate (vracia sa to, čo naozaj prišlo; aj čiastočná platba)
  if OLD.status <> ''rejected'' and NEW.status = ''rejected'' then
    select sum(p.amount) into v_got from fio_payments p where p.matched_order_id = NEW.id and p.currency in ('''', ''EUR'');
  end if;
  if not (OLD.status <> ''rejected'' and NEW.status = ''rejected'' and ((NEW.paid and coalesce(NEW.price, 0) > 0) or coalesce(v_got, 0) > 0)) then');
    v_new := regexp_replace(v_new, 'v_price := replace\(to_char\(NEW\.price[^;]*;', 'v_price := eur(coalesce(nullif(v_got, 0), NEW.price));');
    v_new := replace(v_new, 'Dobropis vystavil systém automaticky (Faktúry).',
      ''' || case when NEW.paid then ''Dobropis vystavil systém automaticky (Faktúry).'' else ''Objednávka ešte nebola označená ako zaplatená (prišla len časť sumy), faktúra sa nevystavila.'' end || ''');
    if strpos(v_new, 'v_got numeric') = 0 or strpos(v_new, 'audit-vlna11:prijate') = 0 or strpos(v_new, 'v_price := eur(') = 0 then
      raise exception 'AUDIT-VLNA11-001: usg_refund_notice sa nedá upraviť.';
    end if;
    execute v_new;
  end if;
end $do$;

-- text päty upozornení (nejde len o ochranu pred zneužitím)
do $do$
declare v_def text := replace(pg_get_functiondef('public.staff_alert(text,text,text)'::regprocedure), chr(13), '');
begin
  if strpos(v_def, ' (ochrana pred zneužitím).') > 0 then execute replace(v_def, ' (ochrana pred zneužitím).', '.'); end if;
end $do$;

-- ------------------------------------------------------------
-- 3. pripomienka USG
-- ------------------------------------------------------------
create or replace function send_reminders()
returns integer
language plpgsql security definer set search_path = public as $function$
-- audit-vlna11
declare
  v_key text := app_secret('resend_api_key');
  v_sms_id text := app_secret('bulkgate_app_id');
  v_sms_token text := app_secret('bulkgate_app_token');
  v_from    text;
  v_iban    text;
  v_fresh   boolean := fio_fresh();
  r         record;
  v_termin  text;
  v_ambul   text;
  v_html    text;
  v_pay     text;
  v_sms     text;
  v_number  text;
  v_count   int := 0;
begin
  select value into v_from from settings where key = 'mail_from';
  if v_from is null or v_from = '' then
    v_from := 'NÚSCH Objednávanie <onboarding@resend.dev>';
  end if;
  v_iban := payment_iban();

  for r in
    select * from orders
    where slot_date = (now() at time zone 'Europe/Bratislava')::date + 1
      and status in ('new', 'confirmed')
      and reminder_sent_at is null
      and notify_patient is not false
  loop
    v_termin := to_char(r.slot_date, 'DD.MM.YYYY') || ' o ' || to_char(r.slot_time, 'HH24:MI');
    v_ambul  := doctor_location(r.doctor);

    -- e-mail
    if coalesce(r.email, '') <> '' and v_key not like 'SEM\_%' then
      v_pay := '';
      if not coalesce(r.paid, false) and coalesce(r.price, 0) > 0 then
        v_pay := '<p style="background:#fef2f2;border-left:4px solid #e2001a;padding:10px 14px;border-radius:8px;font-size:13px">'
          || case when v_fresh then '<b>Evidujeme, že platba zatiaľ nedorazila.</b> Uhraďte, prosím, '
               else '<b>Stav platby sa nám teraz nedá overiť (výpadok spojenia s bankou).</b> Ak ste už zaplatili, nemusíte nič robiť. Ak ešte nie, uhraďte, prosím, ' end
          || eur(r.price) || ' na IBAN ' || case when v_iban is null then '<i>platobné údaje vám pošleme dodatočne</i>' else html_escape(v_iban) end || ', variabilný symbol '
          || html_escape(r.variable_symbol) || case when v_fresh then ' — inak termín nemôžeme garantovať.</p>' else '.</p>' end;
      end if;
      v_html :=
        '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#0f172a">'
        || email_header()
        || '<h2 style="color:#003d7c">Pripomienka: zajtra máte vyšetrenie</h2>'
        || '<p><b>' || html_escape(r.exam_label) || '</b><br>' || v_termin
        || case when coalesce(r.doctor, '') <> '' then '<br>Lekár: ' || html_escape(r.doctor) else '' end
        || case when v_ambul <> '' then '<br>Miesto: <b>' || html_escape(v_ambul) || '</b>' else '' end || '</p>'
        || v_pay
        || case when r.has_referral then '<p style="background:#fef9c3;padding:10px;border-radius:8px;font-size:13px">Nezabudnite si priniesť žiadanku (výmenný lístok).</p>' else '' end
        || '<p style="font-size:13px;color:#64748b">Pod Krásnou hôrkou 1, Bratislava. Príďte, prosím, 15 minút vopred.</p>'
        || '<p style="font-size:13px;color:#64748b">Ak nemôžete prísť, napíšte nám SMS na 0949 000 677 s číslom objednávky ' || html_escape(r.id) || '.</p>'
        || '</div>';
      perform net.http_post(
        url := 'https://api.resend.com/emails',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
        body := jsonb_build_object('from', v_from, 'to', jsonb_build_array(r.email),
          'subject', 'Pripomienka: zajtra ' || to_char(r.slot_time, 'HH24:MI') || ' — USG vyšetrenie', 'html', v_html)
      );
    end if;

    -- SMS (len ak sú vyplnené BulkGate kľúče)
    if v_sms_id not like 'SEM\_%' and v_sms_token not like 'SEM\_%' then
      v_number := sms_number(r.phone);
      if length(v_number) >= 11 then
        v_sms := 'NUSCH: Pripomienka - zajtra ' || to_char(r.slot_time, 'HH24:MI')
          || ' mate USG vysetrenie.'
          || case when v_ambul <> '' then ' Miesto: ' || v_ambul || '.' else '' end
          || case when v_fresh and not coalesce(r.paid, false) and coalesce(r.price, 0) > 0
               then ' Platba zatial nedorazila - uhradte ' || replace(to_char(r.price, 'FM999990D00'), '.', ',') || ' EUR, VS ' || r.variable_symbol || '.' else '' end
          || case when r.has_referral then ' Prineste si ziadanku.' else '' end;
        perform net.http_post(
          url := 'https://portal.bulkgate.com/api/1.0/simple/transactional',
          headers := jsonb_build_object('Content-Type', 'application/json'),
          body := jsonb_build_object(
            'application_id', v_sms_id, 'application_token', v_sms_token,
            'number', v_number, 'text', v_sms, 'unicode', false,
            'sender_id', 'gText', 'sender_id_value', 'NUSCH')
        );
      end if;
    end if;

    update orders set reminder_sent_at = now() where id = r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $function$;
revoke all on function send_reminders() from public, anon, authenticated;

-- premenná pre ad-hoc faktúry (samotná úprava je v bode 9)
do $do$
declare v_def text := replace(pg_get_functiondef('public.issue_missing_invoices()'::regprocedure), chr(13), '');
begin
  if strpos(v_def, 'a adhoc_payments%rowtype') = 0 then
    execute replace(v_def, 'r orders%rowtype;', E'r orders%rowtype;\n  a adhoc_payments%rowtype;');
  end if;
end $do$;

-- ------------------------------------------------------------
-- 5. CT: žiadosť lekára o presun — správny pôvodný termín
-- ------------------------------------------------------------
do $do$
begin
  perform pg_temp.av11_patch('ct_doctor_request_move',
    'v_note := left(''Žiadosť o presun z '' || to_char(v.slot_date, ''DD.MM.YYYY'') || '' '' || to_char(v.slot_time, ''HH24:MI'')',
    '-- audit-vlna11:povodny — pacient pozná termín, ktorý mu bol naposledy oznámený, nie medzikroky
  v_note := left(case
      when v.status = ''new'' and coalesce(v.status_note, '''') ~ ''^Žiadosť o presun z [0-9]{2}[.][0-9]{2}[.][0-9]{4} [0-9]{2}:[0-9]{2}''
        then substring(v.status_note from ''^Žiadosť o presun z [0-9]{2}[.][0-9]{2}[.][0-9]{4} [0-9]{2}:[0-9]{2}'')
      when v.status = ''new'' and coalesce(v.requested_by, '''') <> ''''
        then ''Zmenená žiadosť (pacient o termíne ešte nevie), predtým '' || to_char(v.slot_date, ''DD.MM.YYYY'') || '' '' || to_char(v.slot_time, ''HH24:MI'')
      else ''Žiadosť o presun z '' || to_char(v.slot_date, ''DD.MM.YYYY'') || '' '' || to_char(v.slot_time, ''HH24:MI'') end',
    'audit-vlna11:povodny');

-- ------------------------------------------------------------
-- 6. SMS kódy: denný limit na jedno pripojenie
-- ------------------------------------------------------------
  perform pg_temp.av11_patch('send_phone_otp',
    'if v_ip <> '''' then perform check_rate_limit(''otp-ip:'' || v_ip, 10); end if;',
    'if v_ip <> '''' then perform check_rate_limit(''otp-ip:'' || v_ip, 10); perform check_rate_limit_day(''otp-ip:'' || v_ip, 40); end if; -- audit-vlna11:den',
    'audit-vlna11:den');
  perform pg_temp.av11_patch('angio_send_otp',
    'if v_ip <> '''' then perform check_rate_limit(''otp-ip:'' || v_ip, 10); end if;',
    'if v_ip <> '''' then perform check_rate_limit(''otp-ip:'' || v_ip, 10); perform check_rate_limit_day(''otp-ip:'' || v_ip, 40); end if; -- audit-vlna11:den',
    'audit-vlna11:den');

-- ------------------------------------------------------------
-- 7. CT heslo: limit len na nesprávne pokusy
-- ------------------------------------------------------------
  perform pg_temp.av11_patch('ct_doctor_login',
    'perform check_rate_limit(''ct-doc-login:'' || coalesce(nullif(v_ip, ''''), ''bez-ip''), 10);',
    'perform check_rate_limit(''ct-doc-login:'' || coalesce(nullif(v_ip, ''''), ''bez-ip''), 100); -- audit-vlna11:pokusy (správne prihlásenia limit nemíňajú)
  if (select count(*) from health_events h where h.source = ''ct-login-fail'' and h.detail = v_ip and h.at > now() - interval ''15 minutes'') >= 10 then
    return jsonb_build_object(''ok'', false, ''error'', ''Príliš veľa nesprávnych pokusov. Skúste to, prosím, o 15 minút.'');
  end if;',
    'audit-vlna11:pokusy');

-- ------------------------------------------------------------
-- 8. mazanie: nepotvrdená objednávka ako ostatné (do 7 dní)
-- ------------------------------------------------------------
  perform pg_temp.av11_patch('angio_q_purge',
    'o.status in (''new'', ''rejected'', ''noshow'')', 'o.status in (''rejected'', ''noshow'') /* audit-vlna11:7dni */', 'audit-vlna11:7dni');
  perform pg_temp.av11_patch('angio_purge_orders',
    'status in (''new'', ''rejected'', ''noshow'')', 'status in (''rejected'', ''noshow'') /* audit-vlna11:7dni */', 'audit-vlna11:7dni');
  perform pg_temp.av11_patch('ct_purge_orders',
    'status in (''new'', ''rejected'', ''noshow'')', 'status in (''rejected'', ''noshow'') /* audit-vlna11:7dni */', 'audit-vlna11:7dni');
  perform pg_temp.av11_patch('purge_orders',
    'status in (''new'', ''noshow'')', 'status = ''noshow'' /* audit-vlna11:7dni */', 'audit-vlna11:7dni');
  perform pg_temp.av11_patch('purge_orders',
    'delete from audit_log where at < now() - interval ''90 days'';',
    'delete from audit_log where at < now() - interval ''90 days'';
  delete from adhoc_payments where created_at < now() - interval ''90 days''; -- audit-vlna11:adhoc90 (faktúra ostáva v evidencii faktúr)',
    'audit-vlna11:adhoc90');

-- ------------------------------------------------------------
-- 9. faktúry
-- ------------------------------------------------------------
  perform pg_temp.av11_patch('orders_invoice_trigger',
    'raise warning ''Vystavenie faktúry k % zlyhalo: %'', NEW.id, sqlerrm;',
    'perform health_event(''trigger:faktura'', false, left(NEW.id || '': '' || sqlerrm, 300)); -- audit-vlna11:hlasit',
    'audit-vlna11:hlasit');
  perform pg_temp.av11_patch('orders_invoice_trigger',
    'perform issue_invoice(NEW, ''dobropis'');',
    'perform issue_invoice(NEW, ''dobropis'');
    elsif OLD.status = ''rejected'' and NEW.status <> ''rejected'' and NEW.paid
      and exists (select 1 from invoices i where i.order_id = NEW.id and i.kind = ''dobropis'') then
      -- audit-vlna11:obnovena
      perform staff_alert(''obnovena-'' || NEW.id, ''Obnovená zaplatená objednávka '' || NEW.id || '' — dobropis už bol vystavený'',
        ''<p><b>Zrušená zaplatená objednávka USG '' || html_escape(NEW.id) || '' bola obnovená.</b> Pri zrušení sa vystavil dobropis a pacientovi sa prisľúbilo vrátenie platby.</p>''
        || ''<p>Ak platba ešte nebola vrátená, <b>nevracajte ju</b> a pacientovi to oznámte. Ak už vrátená bola, vyšetrenie treba zaplatiť znova. Doklad k obnovenej objednávke vystavte ručne.</p>'');',
    'audit-vlna11:obnovena');
  perform pg_temp.av11_patch('adhoc_paid_trigger',
    'raise warning ''Ad-hoc faktúra k % zlyhala: %'', NEW.id, sqlerrm;',
    'perform health_event(''trigger:faktura'', false, left(NEW.id || '': '' || sqlerrm, 300)); -- audit-vlna11:hlasit',
    'audit-vlna11:hlasit');
  perform pg_temp.av11_patch('issue_missing_invoices',
    'return v_count;',
    '-- audit-vlna11:adhoc
  for a in
    select * from adhoc_payments x
    where x.paid and x.amount > 0
      and not exists (select 1 from invoices i where i.order_id = x.id and i.kind = ''faktura'')
    order by x.paid_at nulls last, x.created_at
  loop
    perform issue_adhoc_invoice(a);
    v_count := v_count + 1;
  end loop;
  return v_count;',
    'audit-vlna11:adhoc');
end $do$;
-- sumy od 1 000 € (formát by inak vypísal ####)
do $do$
declare r record; v_def text;
begin
  for r in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosrc ~ 'FM9{2,3}0D00' loop
    v_def := regexp_replace(replace(pg_get_functiondef(r.oid), chr(13), ''), 'FM9{2,3}0D00', 'FM999990D00', 'g');
    execute v_def;
  end loop;
end $do$;

-- ------------------------------------------------------------
-- 10. presun termínu: zámok riadku   11. SMS o meškaní   12. rozdiely oproti repozitáru
-- ------------------------------------------------------------
do $do$
begin
  perform pg_temp.av11_patch('reschedule_order', 'select * into v_order from orders where id = p_id;',
    'select * into v_order from orders where id = p_id for update; -- audit-vlna11:zamok', 'audit-vlna11:zamok');
  perform pg_temp.av11_patch('angio_reschedule', 'where id = p_id and status <> ''rejected'';',
    'where id = p_id and status <> ''rejected'' for update; -- audit-vlna11:zamok', 'audit-vlna11:zamok');
  perform pg_temp.av11_patch('ct_reschedule', 'where id = p_id and status <> ''rejected'';',
    'where id = p_id and status <> ''rejected'' for update; -- audit-vlna11:zamok', 'audit-vlna11:zamok');
  perform pg_temp.av11_patch('patient_reschedule', 'and o.status in (''new'', ''confirmed'');',
    'and o.status in (''new'', ''confirmed'')
  for update; -- audit-vlna11:zamok', 'audit-vlna11:zamok');

  perform pg_temp.av11_patch('clinic_delay_sms', 'notify_patient, slot_date, ''''::text as requested_by from orders',
    'notify_patient, slot_date, ''''::text as requested_by, slot_time, duration_min, arrived_at from orders', 'as requested_by, slot_time, duration_min, arrived_at from orders');
  perform pg_temp.av11_patch('clinic_delay_sms', 'notify_patient, slot_date, ''''::text from angio_orders',
    'notify_patient, slot_date, ''''::text, slot_time, duration_min, arrived_at from angio_orders', 'slot_time, duration_min, arrived_at from angio_orders');
  perform pg_temp.av11_patch('clinic_delay_sms', 'coalesce(requested_by, '''') from ct_orders',
    'coalesce(requested_by, ''''), slot_time, duration_min, arrived_at from ct_orders', 'slot_time, duration_min, arrived_at from ct_orders');
  perform pg_temp.av11_patch('clinic_delay_sms', 'and (v_role <> ''lekar'' or doctor = my_doctor())
  )',
    'and (v_role <> ''lekar'' or doctor = my_doctor())
      -- audit-vlna11:po-vysetreni (termín skončil pred viac ako hodinou a pacient neprišiel, alebo je dávno po vyšetrení)
      and (slot_date + slot_time) at time zone ''Europe/Bratislava'' + make_interval(mins => coalesce(duration_min, 0))
          > now() - case when arrived_at is null then interval ''1 hour'' else interval ''3 hours'' end
  )', 'audit-vlna11:po-vysetreni');
end $do$;

do $do$
declare v_def text; v_new text; v_rule text := 'if p_slot_date <= (now() at time zone ''Europe/Bratislava'')::date then
    raise exception ''Online sa dá objednať najskôr na nasledujúci deň. Pri akútnych ťažkostiach volajte 155, inak nám napíšte SMS na 0949 000 677.'';
  end if;
  ';
  f text;
begin
  foreach f in array array['create_order', 'patient_reschedule'] loop
    select replace(pg_get_functiondef(p.oid), chr(13), '') into strict v_def from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.proname = f;
    if strpos(v_def, 'najskôr na nasledujúci deň') > 0 then continue; end if;
    v_new := replace(v_def, 'if (p_slot_date + p_slot_time) at time zone ''Europe/Bratislava'' < now() then',
      v_rule || 'if (p_slot_date + p_slot_time) at time zone ''Europe/Bratislava'' < now() then');
    if v_new = v_def then raise exception 'AUDIT-VLNA11-001: vo funkcii % sa nenašla kontrola termínu.', f; end if;
    execute v_new;
  end loop;

  v_def := replace(pg_get_functiondef('public.list_staff()'::regprocedure), chr(13), '');
  if strpos(v_def, 'mfa_ok()') = 0 then
    v_new := regexp_replace(v_def, '\mbegin\M', E'begin\n  if not mfa_ok() then raise exception ''Vyžaduje sa dvojfaktorové overenie (MFA).''; end if;');
    if v_new = v_def then raise exception 'AUDIT-VLNA11-001: list_staff sa nedá upraviť.'; end if;
    execute v_new;
  end if;
end $do$;

-- „Som tu": aj angiologická ambulancia
create or replace function checkin_lookup(p_phone text)
returns jsonb
language plpgsql security definer set search_path = public as $function$
declare
  v_phone9 text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 9);
  v_today  date := (now() at time zone 'Europe/Bratislava')::date;
  v_ip     text := client_ip();
  result   jsonb;
begin
  if length(v_phone9) < 9 then
    raise exception 'Zadajte celé telefónne číslo.';
  end if;
  if v_ip <> '' then
    perform check_rate_limit('checkin-ip:' || v_ip, 40);
  end if;
  perform check_lookup_limit('checkin:' || v_phone9);

  select coalesce(jsonb_agg(t.x order by t.x->>'slot_time'), '[]'::jsonb) into result
  from (
    select jsonb_build_object('slot_time', o.slot_time, 'arrived_at', o.arrived_at) as x
    from orders o
    where o.slot_date = v_today and o.status in ('new', 'confirmed')
      and right(regexp_replace(o.phone, '\D', '', 'g'), 9) = v_phone9
    union all
    select jsonb_build_object('slot_time', c.slot_time, 'arrived_at', c.arrived_at)
    from ct_orders c
    where c.slot_date = v_today and c.status in ('new', 'confirmed')
      and right(regexp_replace(c.phone, '\D', '', 'g'), 9) = v_phone9
    union all
    select jsonb_build_object('slot_time', a.slot_time, 'arrived_at', a.arrived_at)
    from angio_orders a
    where a.slot_date = v_today and a.status in ('new', 'confirmed')
      and right(regexp_replace(a.phone, '\D', '', 'g'), 9) = v_phone9
  ) t;
  return result;
end $function$;

create or replace function checkin_confirm(p_phone text)
returns boolean
language plpgsql security definer set search_path = public as $function$
declare
  v_phone9 text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 9);
  v_today  date := (now() at time zone 'Europe/Bratislava')::date;
  v_ip     text := client_ip();
  v_n int := 0; v_m int := 0; v_a int := 0;
begin
  if not mfa_ok() then raise exception 'Táto akcia vyžaduje prihlásenie s dvojfaktorovým overením (MFA).'; end if;
  if length(v_phone9) < 9 then
    raise exception 'Zadajte celé telefónne číslo.';
  end if;
  if v_ip <> '' then
    perform check_rate_limit('checkin-ip:' || v_ip, 40);
  end if;
  perform check_lookup_limit('checkin:' || v_phone9);

  update orders o set arrived_at = coalesce(o.arrived_at, now())
  where o.slot_date = v_today and o.status in ('new', 'confirmed')
    and right(regexp_replace(o.phone, '\D', '', 'g'), 9) = v_phone9;
  get diagnostics v_n = row_count;

  update ct_orders c set arrived_at = coalesce(c.arrived_at, now())
  where c.slot_date = v_today and c.status in ('new', 'confirmed')
    and right(regexp_replace(c.phone, '\D', '', 'g'), 9) = v_phone9;
  get diagnostics v_m = row_count;

  update angio_orders a set arrived_at = coalesce(a.arrived_at, now())
  where a.slot_date = v_today and a.status in ('new', 'confirmed')
    and right(regexp_replace(a.phone, '\D', '', 'g'), 9) = v_phone9;
  get diagnostics v_a = row_count;

  return (v_n + v_m + v_a) > 0;
end $function$;

-- ------------------------------------------------------------
-- 13. objednávky vznikajú len cez kontrolované funkcie
-- ------------------------------------------------------------
drop policy if exists "objednavky insert" on orders;
drop policy if exists "ct objednavky insert" on ct_orders;
drop policy if exists "angio objednavky insert" on angio_orders;

alter function attachment_purge_url() set search_path = public;
alter function usg_reminder_reset() set search_path = public;
alter function clinic_reminder_reset() set search_path = public;

-- ------------------------------------------------------------
-- 14. stav systému pre úvodný prehľad (len superadmin)
-- ------------------------------------------------------------
create or replace function system_status()
returns jsonb
language plpgsql stable security definer set search_path = public as $function$
declare v_ok timestamptz; v_bad timestamptz; v_det text; v_http timestamptz; v_http_det text; v_w record; v_c record; v_jobs int := 0; v_day jsonb;
begin
  if coalesce(my_role(), '') <> 'superadmin' or not mfa_ok() then
    raise exception 'Prehľad stavu systému je len pre superadmina (s MFA).';
  end if;
  select max(h.at) into v_ok from health_events h where h.source = 'fio' and h.ok;
  select h.at, h.detail into v_bad, v_det from health_events h where h.source = 'fio' and not h.ok order by h.at desc limit 1;
  select h.at, h.detail into v_http, v_http_det from health_events h
    where h.source = 'http' and not h.ok and h.at > now() - interval '24 hours' order by h.at desc limit 1;
  select h.at, h.ok, h.detail into v_w from health_events h where h.source = 'watchdog' order by h.at desc limit 1;
  select count(*) as n, max(h.at) as at into v_c from health_events h
    where not h.ok and h.at > now() - interval '24 hours' and (h.source like 'trigger:%' or h.source in ('prilohy-purge', 'prilohy-enqueue'));
  begin
    select count(distinct d.jobid) into v_jobs from cron.job_run_details d
      where d.status = 'failed' and d.start_time > now() - interval '24 hours';
  exception when others then v_jobs := 0;
  end;
  return jsonb_build_object(
    'now', now(),
    'bank', jsonb_build_object(
      'set', app_secret('fio_token') not like 'SEM\_%',
      'ok', v_ok is not null and v_ok > now() - interval '2 hours',
      'last_ok', v_ok, 'last_fail', v_bad, 'detail', coalesce(v_det, ''),
      'advice', case when v_ok is not null and v_ok > now() - interval '2 hours' then '' else fio_status_text(coalesce(v_det, '')) end),
    'mail', jsonb_build_object(
      'set', app_secret('resend_api_key') not like 'SEM\_%', 'sms_set', app_secret('bulkgate_app_id') not like 'SEM\_%' and app_secret('bulkgate_app_token') not like 'SEM\_%',
      'ok', v_http is null, 'last_fail', v_http, 'detail', left(coalesce(v_http_det, ''), 200)),
    'jobs', jsonb_build_object('ok', v_jobs = 0 and v_c.n = 0, 'failed', v_jobs, 'caught', v_c.n, 'watchdog_at', v_w.at, 'watchdog_ok', coalesce(v_w.ok, true)),
    'payments_to_check', (select count(*) from health_events h where h.source = 'platba-preverit' and h.at > now() - interval '7 days'),
    'mfa_enforced', coalesce((select s.value from settings s where s.key = 'mfa_enforce'), 'off') = 'on'
  );
end $function$;
revoke all on function system_status() from public, anon;
grant execute on function system_status() to authenticated;

-- vrátenie omylom uzavretej objednávky (Vykonané / Neprišiel → aktívna) nepošle
-- pacientovi druhýkrát „termín potvrdený" (v ambulancii a na CT to už tak je)
do $$
begin
  perform pg_temp.av11_patch('notify_order_emails', 'OLD.status <> ''confirmed'' and NEW.status = ''confirmed''',
    'OLD.status = ''new'' and NEW.status = ''confirmed''', 'OLD.status = ''new'' and NEW.status = ''confirmed''');
  perform pg_temp.av11_patch('notify_order_sms', 'OLD.status <> ''confirmed'' and NEW.status = ''confirmed''',
    'OLD.status = ''new'' and NEW.status = ''confirmed''', 'OLD.status = ''new'' and NEW.status = ''confirmed''');
end $$;

select 'AUDIT-VLNA11-001: OK' as vysledok, fio_diag() as banka;

-- KONIEC SKRIPTU (tento riadok je len poznámka, nič nerobí) 
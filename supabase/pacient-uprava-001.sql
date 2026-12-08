-- ============================================================
-- PACIENT-UPRAVA-001 (8. 12. 2026) — záznam o úprave údajov pacienta
--
-- Od verzie v144 vie personál v karte objednávky (USG, angio, CT)
-- doplniť alebo opraviť meno, dátum narodenia, telefón, e-mail,
-- poisťovňu a pri ručne zadanej objednávke poznámku. Úprava funguje
-- aj bez tohto skriptu (personál má na ňu právo v databáze).
--
-- Tento skript pridá len ZÁZNAM do auditu: kto, kedy a ktoré údaje
-- zmenil (napr. „zmenené: telefón, e-mail") — bez samotných hodnôt.
-- Zapisuje sa len zmena prihláseným personálom; zrušenie objednávky
-- (ktoré údaje maže samo) a nočné čistenie sa nezapisujú.
--
-- Idempotentné. Projekt „USG objednavanie".
-- ============================================================

do $$
begin
  if to_regclass('public.audit_log') is null or to_regclass('public.orders') is null
     or to_regclass('public.angio_orders') is null or to_regclass('public.ct_orders') is null then
    raise exception 'PACIENT-UPRAVA-001: chýbajú tabuľky objednávok — ste v projekte „USG objednavanie"?';
  end if;
end $$;

create or replace function audit_patient_edit()
returns trigger
language plpgsql security definer set search_path = public as $$
declare v text[] := '{}';
begin
  if auth.uid() is null then return NEW; end if;        -- nočné čistenie, SQL editor, pacient bez prihlásenia
  if NEW.status = 'rejected' then return NEW; end if;   -- zrušenie maže údaje samo, to nie je úprava
  if NEW.patient_name is distinct from OLD.patient_name then v := array_append(v, 'meno'); end if;
  if NEW.birth_date is distinct from OLD.birth_date then v := array_append(v, 'dátum narodenia'); end if;
  if NEW.phone is distinct from OLD.phone then v := array_append(v, 'telefón'); end if;
  if NEW.email is distinct from OLD.email then v := array_append(v, 'e-mail'); end if;
  if NEW.insurance is distinct from OLD.insurance then v := array_append(v, 'poisťovňa'); end if;
  if NEW.reason is distinct from OLD.reason then v := array_append(v, 'poznámka'); end if;
  if cardinality(v) > 0 then
    insert into audit_log (user_id, order_id, action, detail)
    values (auth.uid(), NEW.id, 'patient-edit', 'zmenené: ' || array_to_string(v, ', '));
  end if;
  return NEW;
exception when others then
  return NEW;   -- záznam nesmie zablokovať samotnú úpravu
end $$;
revoke all on function audit_patient_edit() from public, anon, authenticated;

drop trigger if exists orders_audit_patient_edit on orders;
create trigger orders_audit_patient_edit
  after update of patient_name, birth_date, phone, email, insurance, reason on orders
  for each row execute function audit_patient_edit();

drop trigger if exists angio_orders_audit_patient_edit on angio_orders;
create trigger angio_orders_audit_patient_edit
  after update of patient_name, birth_date, phone, email, insurance, reason on angio_orders
  for each row execute function audit_patient_edit();

drop trigger if exists ct_orders_audit_patient_edit on ct_orders;
create trigger ct_orders_audit_patient_edit
  after update of patient_name, birth_date, phone, email, insurance, reason on ct_orders
  for each row execute function audit_patient_edit();

select 'PACIENT-UPRAVA-001 OK' as vysledok,
  (select count(*) from pg_trigger where tgname like '%\_audit\_patient\_edit' and not tgisinternal) as tabuliek_so_zaznamom;

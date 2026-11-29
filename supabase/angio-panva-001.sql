-- ============================================================
-- ANGIO-PANVA-001 (29. 11. 2026) — vyšetrenie „Dlhodobá bolesť v podbrušku
-- a panve" v Angiologickej ambulancii č. 1
--
--   ang_k_panva  dlhodobá bolesť v podbrušku a panve, kŕčové žily v oblasti
--                rodidiel, slabín, zadku (podozrenie na panvové venózne ochorenie)
--
--  • bez žiadanky, 20 minút — názov, popis, dĺžku aj žiadanku zmeníte v správe
--    ambulancie → Cenník;
--  • priradí sa LEN lekárovi „MUDr. Lukáš Vincze…" (jeho zoznamu vyšetrení);
--    k nemu sa pacientky objednajú a len on uvidí odpovede z dotazníka
--    (dotaznik-001). Lekár s prázdnym zoznamom vyšetrení robí všetky vyšetrenia,
--    takže aj toto — ak taký je, výsledok to vypíše;
--  • téma „panva" z konzultácií odkazuje na toto vyšetrenie (src/triaz.js);
--  • existujúce vyšetrenia sa nemenia; už pridané sa neprepíše.
--
-- Idempotentné. Projekt „USG objednavanie". Spúšťať po angio-konzultacie-001.sql.
-- ============================================================

do $$
begin
  if to_regclass('public.angio_pricelist') is null or not exists (
       select 1 from information_schema.columns where table_schema = 'public' and table_name = 'angio_pricelist' and column_name = 'requires_referral') then
    raise exception 'ANGIO-PANVA-001: chýba tabuľka vyšetrení ambulancie — ste v projekte „USG objednavanie"?';
  end if;
end $$;

insert into angio_pricelist (id, label, description, instructions, duration_slots, active, sort_order, requires_referral)
values ('ang_k_panva',
  'Dlhodobá bolesť v podbrušku a panve – vyšetrenie panvových žíl',
  'Posúdenie, či za dlhodobou bolesťou v podbrušku alebo kŕčovými žilami v oblasti rodidiel, slabín či zadku môžu byť rozšírené panvové žily.',
  'Pred vyšetrením vám pošleme SMS a e-mailom odkaz na krátky dotazník — vyplňte ho, prosím, doma. Prineste si správu z gynekologického vyšetrenia (aj ultrazvuk), doterajšie nálezy (ultrazvuk, CT, MR — aj na CD) a zoznam liekov.',
  4, true, coalesce((select max(sort_order) from angio_pricelist), 0) + 1, false)
on conflict (id) do nothing;

do $$
declare v_doc jsonb; v_out jsonb := '[]'::jsonb; d jsonb; ids jsonb; v_hit int := 0;
begin
  select value::jsonb into v_doc from settings where key = 'angio_doctors';
  if v_doc is null or jsonb_typeof(v_doc) <> 'array' then
    raise notice 'ANGIO-PANVA-001: zoznam lekárov nie je nastavený — vyšetrenie robí každý lekár.';
    return;
  end if;
  for d in select * from jsonb_array_elements(v_doc) loop
    ids := coalesce(d -> 'examTypeIds', '[]'::jsonb);
    if coalesce(d ->> 'name', '') like 'MUDr. Lukáš Vincze%' then
      v_hit := v_hit + 1;
      if jsonb_typeof(ids) = 'array' and jsonb_array_length(ids) > 0 and not ids @> '["ang_k_panva"]'::jsonb then
        d := jsonb_set(d, '{examTypeIds}', ids || '["ang_k_panva"]'::jsonb);
      end if;
    end if;
    v_out := v_out || jsonb_build_array(d);
  end loop;
  if v_hit = 0 then raise notice 'ANGIO-PANVA-001: lekár „MUDr. Lukáš Vincze" sa v zozname lekárov nenašiel — priraďte vyšetrenie v správe → Lekári.'; end if;
  if v_out is distinct from v_doc then update settings set value = v_out::text where key = 'angio_doctors'; end if;
end $$;

notify pgrst, 'reload schema';

select 'ANGIO-PANVA-001 OK' as vysledok,
  (select active from angio_pricelist where id = 'ang_k_panva') as vysetrenie_aktivne,
  (select string_agg(d ->> 'name', ', ') from jsonb_array_elements(coalesce((select value::jsonb from settings where key = 'angio_doctors'), '[]'::jsonb)) d
     where d -> 'examTypeIds' @> '["ang_k_panva"]'::jsonb
        or jsonb_array_length(coalesce(d -> 'examTypeIds', '[]'::jsonb)) = 0) as ponukaju_lekari;

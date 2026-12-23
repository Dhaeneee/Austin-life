-- zonder de code van 6 cijfers (aal2) geeft de database niets van Austin HQ vrij
create policy tweede_slot on public.hq_docs as restrictive for all to authenticated using ((select auth.jwt()->>'aal') = 'aal2') with check ((select auth.jwt()->>'aal') = 'aal2');
create policy tweede_slot on public.hq_sleutel as restrictive for all to authenticated using ((select auth.jwt()->>'aal') = 'aal2');
create policy tweede_slot on public.hq_melding as restrictive for all to authenticated using ((select auth.jwt()->>'aal') = 'aal2');

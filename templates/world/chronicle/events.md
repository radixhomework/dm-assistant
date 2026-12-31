# Events

*World → Chronicle*

## Fields

1. **Illustration** — image of the event
   <!-- coderabbit-ai-generated:v1 -->

   <!-- coderabbit-ai-generated-section:v1:3aa09355f4036cd39d40c0a33d5db5e49e7ea951c3ac5e8eaa4cfb493db9eb74 -->

2. **Start** — start date (world calendar, possibly partial: year only); a recurring event may give a month with an optional day and no year. The recurrence interval controls which years contain occurrences.

   <!-- /coderabbit-ai-generated:v1 -->
3. **End** — end date; when present, the event is a period (a month and a day without a year for a recurring event)
4. **Recurrence** — repeat frequency (every x weeks, x months or x years), anchored on the start date; required when a date goes without a year
5. **Origin** — place of origin of the event (single reference to a Place, Nation or Natural landmark)
6. **Public description** — description of the event for the players
7. **Private description** — secrets and details of the event
8. **Geography** — places associated with the event (multiple references to Places, Nations or Natural landmarks)
9. **Characters** — characters and entities associated with the event
10. **Events** — other associated events (self-reference)

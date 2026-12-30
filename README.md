# Weekly menu

A shared family meal planner. Add dishes for breakfast, lunch, evening snack and dinner, then fill the week at random with no repeats.

- `index.html`: the page and the planner
- `store.js`: sign-in, family membership and shared data
- `vendor/supabase.js`: supabase-js 2.120.1
- `supabase/schema.sql`: database tables and access rules

Hosted on GitHub Pages, with no build step. Data lives in Supabase and each family can read and change only its own. The key in `store.js` is the publishable one, which is meant to be public.

Live at https://keya-mehta.github.io/MealPlanner/

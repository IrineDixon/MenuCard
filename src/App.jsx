import React, { useEffect, useMemo, useRef, useState } from "react";

// Taylor's Pantry Chef — Single-file React app
// - Uses TheMealDB public API (no auth) to search by ingredient
// - Optional filters: time (heuristic), avoid ingredient
// - Click a card to see full recipe details
// - Favorites stored in localStorage
//
// Notes for running in CodeSandbox/StackBlitz:
// • Use a React + Tailwind starter for best visuals, or remove classNames and add your own CSS.
// • This file can be used as App.jsx in a Vite React project.

export default function App() {
  // ------- UI State -------
  const [ingredient, setIngredient] = useState(() => {
    try { return localStorage.getItem("tpc_ingredient") || "chicken"; } catch { return "chicken"; }
  }); // sensible default for first render
  const [avoid, setAvoid] = useState(() => {
    try { return localStorage.getItem("tpc_avoid") || ""; } catch { return ""; }
  });
  const [timePref, setTimePref] = useState(() => {
    try { return localStorage.getItem("tpc_timePref") || "any"; } catch { return "any"; }
  }); // any | quick | moderate | long
  const [meals, setMeals] = useState([]); // shallow results from filter endpoint
  const [page, setPage] = useState(1); // simple pagination (client-side)
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null); // meal details for modal
  const [detailsCache, setDetailsCache] = useState(() => new Map());
  const [favorites, setFavorites] = useState(() => loadFavorites());
  const [showFavorites, setShowFavorites] = useState(() => {
    try { return localStorage.getItem("tpc_showFavorites") === "true"; } catch { return false; }
  });
  const [sortBy, setSortBy] = useState(() => {
    try { return localStorage.getItem("tpc_sortBy") || "default"; } catch { return "default"; }
  }); // default | name | effort
  const [viewMode, setViewMode] = useState(() => {
    try { return localStorage.getItem("tpc_viewMode") || "grid"; } catch { return "grid"; }
  }); // grid | list
  const [routeRecipeId, setRouteRecipeId] = useState(() => {
    const hash = window.location.hash || "";
    const m = hash.match(/^#\/recipe\/(\d+)/);
    return m ? m[1] : null;
  });
  const [routeAdd, setRouteAdd] = useState(() => (window.location.hash || "").startsWith("#/add"));
  const [userRecipes, setUserRecipes] = useState(() => {
    try {
      const raw = localStorage.getItem("tpc_user_recipes");
      return raw ? JSON.parse(raw) : [];
    } catch { return []; }
  });
  // theme removed

  const pageSize = 12;
  const controllerRef = useRef(null);

  // ------- Effects -------
  useEffect(() => {
    // fetch on mount for default ingredient
    performSearch(ingredient);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash || "";
      const m = h.match(/^#\/recipe\/(\d+)/);
      const id = m ? m[1] : null;
      setRouteRecipeId(id);
      setRouteAdd(h.startsWith("#/add"));
      if (id && !detailsCache.get(id)) prefetchDetails([id]);
    };
    window.addEventListener('hashchange', onHash);
    // run once for initial hash
    onHash();
    return () => window.removeEventListener('hashchange', onHash);
  }, [detailsCache]);

  function goToRecipe(id) {
    window.location.hash = `#/recipe/${id}`;
  }

  // ------- Helpers -------
  function loadFavorites() {
    try {
      const raw = localStorage.getItem("tpc_favorites");
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function saveFavorites(next) {
    localStorage.setItem("tpc_favorites", JSON.stringify(next));
  }

  function toggleFavorite(meal) {
    setFavorites((prev) => {
      const next = { ...prev };
      if (next[meal.idMeal]) delete next[meal.idMeal];
      else next[meal.idMeal] = { idMeal: meal.idMeal, strMeal: meal.strMeal, strMealThumb: meal.strMealThumb };
      saveFavorites(next);
      return next;
    });
  }

  function deleteUserRecipe(id) {
    // remove from user list
    setUserRecipes((prev) => {
      const next = (prev || []).filter((r) => r.idMeal !== id);
      try { localStorage.setItem("tpc_user_recipes", JSON.stringify(next)); } catch {}
      return next;
    });
    // remove from favorites
    setFavorites((prev) => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
        try { localStorage.setItem("tpc_favorites", JSON.stringify(next)); } catch {}
      }
      return next;
    });
    // remove cached details
    setDetailsCache((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
    // navigate back to list
    try { window.history.replaceState(null, '', ' '); } catch {}
    setRouteRecipeId(null);
  }

  async function performSearch(q) {
    if (!q || !q.trim()) {
      setError("Please enter at least one ingredient.");
      setMeals([]);
      return;
    }
    setError("");
    setLoading(true);
    setSelected(null);
    setPage(1);

    // cancel any in-flight request
    if (controllerRef.current) controllerRef.current.abort();
    controllerRef.current = new AbortController();

    try {
      const url = `https://www.themealdb.com/api/json/v1/1/filter.php?i=${encodeURIComponent(q.trim())}`;
      const res = await fetch(url, { signal: controllerRef.current.signal });
      if (!res.ok) throw new Error(`Network error: ${res.status}`);
      const data = await res.json();
      const list = data?.meals || [];
      setMeals(Array.isArray(list) ? list : []);
      // prefetch details for first page to enable time/avoid filters
      const firstIds = (Array.isArray(list) ? list.slice(0, pageSize) : []).map((m) => m.idMeal);
      await prefetchDetails(firstIds);
    } catch (e) {
      if (e.name !== "AbortError") {
        setError(e.message || "Something went wrong. Please try again.");
        setMeals([]);
      }
    } finally {
      setLoading(false);
    }
  }

  // Reusable random pick logic for Surprise actions
  async function handleRandomPick() {
    try {
      if (visibleMeals.length > 0) {
        const idx = Math.floor(Math.random() * visibleMeals.length);
        const m = visibleMeals[idx];
        const details = detailsCache.get(m.idMeal);
        if (details) {
          goToRecipe(m.idMeal);
        } else {
          const cache = await prefetchDetails([m.idMeal]);
          const d = (cache || detailsCache).get(m.idMeal);
          if (d) goToRecipe(m.idMeal);
        }
        return;
      }

      // Fallback: true random from API
      setLoading(true);
      const res = await fetch('https://www.themealdb.com/api/json/v1/1/random.php');
      const data = await res.json();
      const meal = data?.meals?.[0];
      if (meal?.idMeal) {
        const enriched = enrichMeal(meal);
        setDetailsCache((prev) => {
          const next = new Map(prev);
          next.set(enriched.idMeal, enriched);
          return next;
        });
        goToRecipe(enriched.idMeal);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  async function prefetchDetails(ids) {
    const missing = ids.filter((id) => !detailsCache.has(id));
    if (missing.length === 0) return detailsCache;

    const lookups = await Promise.allSettled(
      missing.map((id) => fetch(`https://www.themealdb.com/api/json/v1/1/lookup.php?i=${id}`).then((r) => r.json()))
    );

    const nextCache = new Map(detailsCache);
    for (const r of lookups) {
      if (r.status === "fulfilled") {
        const meal = r.value?.meals?.[0];
        if (meal?.idMeal) nextCache.set(meal.idMeal, enrichMeal(meal));
      }
    }
    setDetailsCache(nextCache);
    return nextCache;
  }

  function enrichMeal(meal) {
    // Build ingredients array and simple heuristics
    const ingredients = [];
    for (let i = 1; i <= 20; i++) {
      const ing = meal[`strIngredient${i}`];
      const measure = meal[`strMeasure${i}`];
      if (ing && ing.trim()) ingredients.push({ name: ing.trim().toLowerCase(), measure: (measure || "").trim() });
    }
    const steps = (meal.strInstructions || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

    let effort = "moderate";
    const ingCount = ingredients.length;
    const stepCount = steps.length;
    if (ingCount <= 7 && stepCount <= 6) effort = "quick";
    else if (ingCount > 12 || stepCount > 12) effort = "long";

    return {
      ...meal,
      __ingredients: ingredients,
      __steps: steps,
      __effort: effort,
    };
  }

  // theme side effects removed

  // persist selection preferences
  useEffect(() => { try { localStorage.setItem("tpc_ingredient", ingredient); } catch {} }, [ingredient]);
  useEffect(() => { try { localStorage.setItem("tpc_avoid", avoid); } catch {} }, [avoid]);
  useEffect(() => { try { localStorage.setItem("tpc_timePref", timePref); } catch {} }, [timePref]);
  useEffect(() => { try { localStorage.setItem("tpc_sortBy", sortBy); } catch {} }, [sortBy]);
  useEffect(() => { try { localStorage.setItem("tpc_showFavorites", String(showFavorites)); } catch {} }, [showFavorites]);
  useEffect(() => { try { localStorage.setItem("tpc_viewMode", viewMode); } catch {} }, [viewMode]);

  // computed list for current page (and filters applied using cached details when available)
  const visibleMeals = useMemo(() => {
    const start = 0;
    const end = page * pageSize;
    let slice = meals.slice(start, end);

    // apply avoid + time filters only when we have details; otherwise keep item
    slice = slice.filter((m) => {
      const details = detailsCache.get(m.idMeal);
      if (!details) return true; // allow until details arrive

      if (avoid && avoid.trim()) {
        const avoidSet = new Set(
          avoid
            .toLowerCase()
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean)
        );
        const names = details.__ingredients.map((x) => x.name);
        for (const a of avoidSet) if (names.some((n) => n.includes(a))) return false;
      }

      if (timePref !== "any") {
        if (details.__effort !== timePref) return false;
      }

      return true;
    });

    // sorting
    if (sortBy === 'name') {
      slice = [...slice].sort((a, b) => (a.strMeal || '').localeCompare(b.strMeal || ''));
    } else if (sortBy === 'effort') {
      const order = { quick: 0, moderate: 1, long: 2 };
      slice = [...slice].sort((a, b) => {
        const da = detailsCache.get(a.idMeal);
        const db = detailsCache.get(b.idMeal);
        const ea = order[da?.__effort] ?? 99;
        const eb = order[db?.__effort] ?? 99;
        return ea - eb;
      });
    }

    return slice;
  }, [meals, page, pageSize, avoid, timePref, detailsCache, sortBy]);

  // ensure we prefetch detail for any ids appearing in view
  useEffect(() => {
    prefetchDetails(visibleMeals.map((m) => m.idMeal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleMeals.map((m) => m.idMeal).join(",")]);

  // Ensure user-added recipes are available in the details cache (no network fetch)
  useEffect(() => {
    if (!Array.isArray(userRecipes)) return;
    setDetailsCache((prev) => {
      const next = new Map(prev);
      for (const r of userRecipes) {
        if (r?.idMeal && !next.has(r.idMeal)) next.set(r.idMeal, r);
      }
      return next;
    });
  }, [JSON.stringify(userRecipes.map((r) => r.idMeal))]);

  // ------- UI Components -------
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 backdrop-blur bg-white/80 border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center gap-3">
          <span className="text-2xl">🍳</span>
          <h1 className="text-xl md:text-2xl font-semibold">Kitchen Support</h1>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => { window.location.hash = '#/add'; }}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 shadow-sm text-sm"
              title="Add recipe"
            >
              ➕ Add Recipe
            </button>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="hidden sm:block px-2 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm"
              title="Sort results"
            >
              <option value="default">Sort: Default</option>
              <option value="name">Sort: Name</option>
              <option value="effort">Sort: Effort</option>
            </select>
            {/* theme toggle removed */}
            <button
              onClick={() => setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 shadow-sm text-sm"
              title="Toggle view"
            >
              {viewMode === 'grid' ? '🔳 Grid' : '📄 List'}
            </button>
            {showFavorites ? (
              <button
                onClick={() => setShowFavorites(false)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 shadow-sm text-sm"
              >
                🔎 Browse
              </button>
            ) : (
              <button
                onClick={() => setShowFavorites(true)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 shadow-sm text-sm"
              >
                ❤️ Favorites ({Object.keys(favorites || {}).length})
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-4">
        {routeAdd ? (
          <AddRecipe onAdd={(newRecipe) => {
            setUserRecipes((prev) => {
              const next = [newRecipe, ...prev];
              try { localStorage.setItem("tpc_user_recipes", JSON.stringify(next)); } catch {}
              return next;
            });
            // hydrate cache so it opens instantly without fetching
            setDetailsCache((prev) => {
              const next = new Map(prev);
              next.set(newRecipe.idMeal, newRecipe);
              return next;
            });
            window.location.hash = '';
          }} />
        ) : routeRecipeId ? (
          <RecipePage
            meal={detailsCache.get(routeRecipeId)}
            onBack={() => { window.history.replaceState(null, '', ' '); setRouteRecipeId(null); }}
            onFav={() => {
              const d = detailsCache.get(routeRecipeId);
              if (d) toggleFavorite(d);
            }}
            isFav={Boolean(favorites[routeRecipeId])}
          />
        ) : routeAdd ? (
          <AddRecipe onAdd={(newRecipe) => {
            setUserRecipes((prev) => [newRecipe, ...prev]);
            setRouteAdd(false);
            window.history.back();
          }} />
        ) : showFavorites ? (
          <FavoritesView
            favorites={favorites}
            detailsCache={detailsCache}
            onPrefetchDetails={prefetchDetails}
            onSelect={(m) => {
              const d = detailsCache.get(m.idMeal);
              if (d) setSelected(d);
              else {
                prefetchDetails([m.idMeal]).then(() => {
                  const now = detailsCache.get(m.idMeal);
                  setSelected(now || null);
                });
              }
            }}
            onToggleFavorite={toggleFavorite}
          />
        ) : (
          <>
        <SearchForm
          ingredient={ingredient}
          setIngredient={setIngredient}
          avoid={avoid}
          setAvoid={setAvoid}
          timePref={timePref}
          setTimePref={setTimePref}
          onSubmit={() => performSearch(ingredient)}
          loading={loading}
        />

        <Controls
              onRandomPick={handleRandomPick}
        />

        {error && (
          <div className="my-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
            {error}
          </div>
        )}

        <Results
          loading={loading}
              meals={[...userRecipes.map((u) => ({ idMeal: u.idMeal, strMeal: u.strMeal, strMealThumb: u.strMealThumb })), ...visibleMeals]}
          detailsCache={detailsCache}
          onSelect={(m) => {
            const d = detailsCache.get(m.idMeal);
            if (d) setSelected(d);
                else {
                  prefetchDetails([m.idMeal]).then((cache) => {
                    const now = (cache || detailsCache).get(m.idMeal);
                    if (now) setSelected(now);
                  });
                }
          }}
          onLoadMore={() => setPage((p) => p + 1)}
          hasMore={meals.length > visibleMeals.length}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
              viewMode={viewMode}
        />

        <FavoritesBar
          favorites={favorites}
          onClick={(fav) => {
            const d = detailsCache.get(fav.idMeal);
            if (d) setSelected(d);
            else {
              // fetch detail then open
              prefetchDetails([fav.idMeal]).then(() => {
                const now = detailsCache.get(fav.idMeal);
                setSelected(now || null);
              });
            }
          }}
          onRemove={(fav) => toggleFavorite(fav)}
        />
          </>
        )}
      </main>

      {selected && (
        <DetailsModal
          meal={selected}
          onClose={() => setSelected(null)}
          onFav={() => toggleFavorite(selected)}
          isFav={Boolean(favorites[selected.idMeal])}
          avoid={avoid}
          onSurprise={handleRandomPick}
        />
      )}
    </div>
  );
}

function SearchForm({ ingredient, setIngredient, avoid, setAvoid, timePref, setTimePref, onSubmit, loading }) {
  const [local, setLocal] = useState(ingredient);
  const timerRef = useRef(null);

  useEffect(() => setLocal(ingredient), [ingredient]);

  function handleChange(v) {
    setLocal(v);
    // Debounce mirror to parent state for a snappy feel, submit is manual via button/enter
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setIngredient(v);
    }, 250);
  }

  return (
    <div className="mb-4 bg-white border border-slate-200 rounded-2xl p-3 md:p-4 shadow-sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="grid gap-3 md:grid-cols-2"
      >
        <div className="flex items-stretch gap-2">
          <label htmlFor="ingredient" className="sr-only">Ingredient</label>
          <input
            id="ingredient"
            type="text"
            value={local}
            onChange={(e) => handleChange(e.target.value)}
            placeholder="Search by ingredient (e.g., chicken)"
            className="flex-1 h-11 px-3 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-400 bg-white placeholder:text-slate-400"
            autoComplete="off"
          />
        </div>
        <div className="flex items-stretch gap-2">
          <label htmlFor="avoid" className="sr-only">Avoid</label>
          <input
            id="avoid"
            type="text"
            value={avoid}
            onChange={(e) => setAvoid(e.target.value)}
            placeholder="Avoid (e.g., onion, dairy)"
            className="flex-1 h-11 px-3 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-400 bg-white placeholder:text-slate-400"
          />
        </div>
        <div className="flex items-stretch gap-2">
          <label htmlFor="time" className="sr-only">Time</label>
          <select
            id="time"
            value={timePref}
            onChange={(e) => setTimePref(e.target.value)}
            className="flex-1 h-11 px-3 rounded-xl border border-slate-300 bg-white"
          >
            <option value="any">Any time</option>
            <option value="quick">Quick (~≤30m)</option>
            <option value="moderate">Moderate (~45m)</option>
            <option value="long">Leisurely (1h+)</option>
          </select>
        </div>
        <div className="flex items-stretch">
          <div className="flex gap-2 w-full">
            <button
              type="button"
              onClick={() => { setLocal(""); setIngredient(""); setAvoid(""); setTimePref("any"); }}
              disabled={loading}
              className="w-1/2 inline-flex justify-center items-center gap-2 h-11 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 shadow-sm text-slate-900"
            >
              ✨ Clear
            </button>
        <button
          type="submit"
          disabled={loading}
              className="w-1/2 inline-flex justify-center items-center gap-2 h-11 px-4 rounded-xl bg-slate-900 text-white disabled:opacity-60 shadow-sm hover:bg-slate-800 transition"
        >
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Spinner /> Searching
            </span>
          ) : (
            <span className="inline-flex items-center gap-2">🔎 Search</span>
          )}
        </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function Controls({ onRandomPick }) {
  return (
    <div className="mb-4 flex items-center">
        <button
          type="button"
          onClick={onRandomPick}
          className="w-full sm:w-auto px-4 py-2 h-10 rounded-xl border border-slate-300 hover:bg-white shadow-sm relative z-10"
        >
          🎲 Surprise Me
        </button>
    </div>
  );
}

function Results({ loading, meals, detailsCache, onSelect, onLoadMore, hasMore, favorites, onToggleFavorite, viewMode }) {
  if (loading && meals.length === 0) {
    return (
      <div className={viewMode === 'list' ? "grid grid-cols-1 gap-2" : "grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2"}>
        {Array.from({ length: 9 }).map((_, i) => (
          <div key={i} className="p-1">
            <div className="h-28 md:h-32 rounded-2xl bg-slate-200 animate-pulse" />
          </div>
        ))}
      </div>
    );
  }

  if (!loading && meals.length === 0) {
    return (
      <div className="p-4 rounded-2xl bg-white border border-slate-200 text-center">
        <p className="text-slate-600 text-sm">No meals found. Try a different ingredient.</p>
      </div>
    );
  }

  return (
    <>
      <div className={viewMode === 'list' ? "grid grid-cols-1 gap-2" : "grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2"}>
        {meals.map((m) => (
          <div key={m.idMeal} className="p-1">
            <MealCard
              meal={m}
              details={detailsCache.get(m.idMeal)}
              onClick={() => onSelect(m)}
              isFav={Boolean(favorites[m.idMeal])}
              onFav={(e) => {
                e.stopPropagation();
                onToggleFavorite(m);
              }}
              listMode={viewMode === 'list'}
            />
          </div>
        ))}
      </div>
        <div className="flex justify-center mt-4">
        {hasMore ? (
          <button onClick={onLoadMore} className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 shadow-sm text-sm">
            Load more
          </button>
        ) : (
          <span className="text-sm text-slate-500">End of results</span>
      )}
      </div>
    </>
  );
}

function MealCard({ meal, details, onClick, isFav, onFav, listMode }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      className={
        listMode
          ? "group hover-card rounded-2xl overflow-hidden bg-white border border-slate-200 shadow-sm cursor-pointer flex flex-row relative"
          : "group hover-card rounded-2xl overflow-hidden bg-white border border-slate-200 shadow-sm cursor-pointer flex flex-col relative"
      }
      style={{ pointerEvents: 'auto' }}
    >
      <div
        className={listMode ? "w-36 h-24 overflow-hidden bg-slate-100 relative z-20 cursor-pointer" : "h-28 md:h-32 overflow-hidden bg-slate-100 relative z-20 cursor-pointer"}
        onClick={(e) => { e.stopPropagation(); window.location.hash = `#/recipe/${meal.idMeal}`; }}
        title="Open recipe"
      >
        <img
          src={meal.strMealThumb}
          alt={meal.strMeal}
          loading="lazy"
          className={listMode ? "w-full h-full object-cover hover-card-image" : "w-full h-full object-cover hover-card-image"}
        />
      </div>
      <div className={listMode ? "p-3 flex-1 flex flex-col gap-1.5" : "p-2 flex-1 flex flex-col gap-1.5"}>
        <div className="flex items-start gap-2">
          <h3
            className={listMode ? "font-semibold text-base leading-tight flex-1 truncate cursor-pointer" : "font-semibold text-sm leading-tight flex-1 truncate cursor-pointer"}
            title={meal.strMeal}
            onClick={onClick}
          >{meal.strMeal}</h3>
          <button
            title={isFav ? "Remove favorite" : "Save favorite"}
            onClick={onFav}
            className={`text-lg relative z-20 ${isFav ? "" : "opacity-60"}`}
            aria-label="toggle favorite"
          >
            {isFav ? "❤️" : "🤍"}
          </button>
        </div>
        <div className={listMode ? "text-xs text-slate-600 flex items-center gap-1.5" : "text-[10px] text-slate-600 flex items-center gap-1.5"}>
          {details ? (
            <>
              <Badge>{details.strCategory}</Badge>
              <Badge>{details.strArea}</Badge>
              <Badge>{prettyEffort(details.__effort)}</Badge>
            </>
          ) : (
            <span className="inline-flex items-center gap-1"><Spinner tiny /> fetching…</span>
          )}
        </div>
        {details && (
          <div className="mt-1 text-[11px] text-slate-700 space-y-1">
            <p>
              <span className="font-medium">Ingredients:</span> {details.__ingredients.slice(0, 3).map((i) => i.name).join(", ")}
              {details.__ingredients.length > 3 ? "…" : ""}
            </p>
            <p>
              <span className="font-medium">About:</span> {(details.__steps && details.__steps[0]) ? details.__steps[0].slice(0, 100) + (details.__steps[0].length > 100 ? '…' : '') : (details.strInstructions || '').slice(0, 100) + (((details.strInstructions || '').length > 100) ? '…' : '')}
            </p>
            <div>
              <button
                onClick={(e) => { e.stopPropagation(); window.location.hash = `#/recipe/${meal.idMeal}`; }}
                className="relative z-20 inline-block text-xs underline"
              >
                Read more
              </button>
      </div>
          </div>
        )}
      </div>
      <div className="absolute inset-0 z-10" onClick={onClick} aria-hidden="true" />
    </div>
  );
}

function FavoritesBar({ favorites, onClick, onRemove }) {
  const favs = Object.values(favorites || {});
  if (favs.length === 0) return null;
  return (
    <div className="mt-8">
      <h2 className="text-sm font-semibold text-slate-700 mb-2">Your favorites</h2>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {favs.map((f) => (
          <div key={f.idMeal} className="min-w-[200px] max-w-[220px] rounded-xl overflow-hidden bg-white border border-slate-200 shadow-sm">
            <button onClick={() => onClick(f)} className="text-left w-full">
              <img src={f.strMealThumb} alt={f.strMeal} className="w-full h-28 object-cover" />
              <div className="p-2 text-sm line-clamp-2">{f.strMeal}</div>
            </button>
            <div className="flex justify-between items-center px-2 pb-2">
              <button onClick={() => onClick(f)} className="text-xs underline">Open</button>
              <button onClick={() => onRemove(f)} className="text-xs text-rose-600">Remove</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FavoritesView({ favorites, detailsCache, onPrefetchDetails, onSelect, onToggleFavorite }) {
  useEffect(() => {
    const ids = Object.values(favorites || {}).map((f) => f.idMeal);
    if (ids.length > 0) {
      // best-effort prefetch; parent has access to prefetch via closure
      if (typeof onPrefetchDetails === "function") onPrefetchDetails(ids);
    }
  }, [Object.values(favorites || {}).map((f) => f.idMeal).join(",")]);

  const allMeals = useMemo(() => {
    const userRecipes = JSON.parse(localStorage.getItem("tpc_user_recipes") || "[]");
    return [...userRecipes, ...(meals || [])];
  }, [meals]);

  if (allMeals.length === 0) {
    return (
      <div className="p-4 rounded-2xl bg-white border border-slate-200 text-center">
        <p className="text-slate-600 text-sm">No favorites yet. Add some from the results.</p>
      </div>
    );
  }

  return (
    <div>
      <h2 className="text-lg font-semibold mb-3">Your Favorites</h2>
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2">
        {allMeals.map((m) => (
          <div key={m.idMeal} className="p-1">
            <MealCard
              meal={m}
              details={detailsCache.get(m.idMeal)}
              onClick={() => onSelect(m)}
              isFav={true}
              onFav={(e) => {
                e.stopPropagation();
                onToggleFavorite(m);
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function RecipePage({ meal, onBack, onFav, isFav }) {
  if (!meal) {
    return (
      <div className="p-4 rounded-2xl bg-white border border-slate-200">
        <button onClick={onBack} className="text-sm underline">← Back</button>
        <div className="mt-2 text-slate-600 text-sm">Loading recipe…</div>
      </div>
    );
  }
  const ingredients = meal.__ingredients || [];
  const isUserRecipe = !meal.idMeal.startsWith('5'); // heuristic won't be reliable; instead check for marker
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between">
        <button onClick={onBack} className="text-sm underline">← Back</button>
        <div className="flex items-center gap-3">
          <button onClick={onFav} className="text-xl" title={isFav ? "Remove favorite" : "Save favorite"}>
            {isFav ? "❤️" : "🤍"}
          </button>
          {meal.strCategory === 'User' && (
            <button
              onClick={() => deleteUserRecipe(meal.idMeal)}
              className="text-sm px-3 py-1 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50"
              title="Delete recipe"
            >
              🗑 Delete
            </button>
          )}
        </div>
      </div>
      <h2 className="text-2xl font-semibold">{meal.strMeal}</h2>
      <img src={meal.strMealThumb} alt={meal.strMeal} className="w-full max-h-80 object-cover rounded-xl border border-slate-200" />
      <div className="flex gap-2 text-sm text-slate-700">
        <Badge>{meal.strCategory}</Badge>
        <Badge>{meal.strArea}</Badge>
        <Badge>{prettyEffort(meal.__effort)}</Badge>
      </div>
      <div className="grid md:grid-cols-2 gap-6">
        <div>
          <h3 className="font-semibold mb-2">Ingredients</h3>
          <ul className="list-disc pl-5 space-y-1 text-sm">
            {ingredients.map((i, idx) => (
              <li key={idx}><span className="capitalize">{i.name}</span>{i.measure ? ` — ${i.measure}` : ""}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="font-semibold mb-2">Instructions</h3>
          <ol className="list-decimal pl-5 space-y-2 text-sm">
            {meal.__steps.length > 0 ? (
              meal.__steps.map((s, idx) => <li key={idx}>{s}</li>)
            ) : (
              <li>{meal.strInstructions}</li>
            )}
          </ol>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        {meal.strSource && (
          <a href={meal.strSource} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">
            📖 Source
          </a>
        )}
        {meal.strYoutube && (
          <a href={meal.strYoutube} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">
            ▶️ YouTube
          </a>
        )}
      </div>
    </div>
  );
}

function AddRecipe({ onAdd }) {
  const [title, setTitle] = useState("");
  const [image, setImage] = useState("");
  const [prepTime, setPrepTime] = useState("");
  const [cookTime, setCookTime] = useState("");
  const [servings, setServings] = useState("");
  const [ingredients, setIngredients] = useState([""]);
  const [instructions, setInstructions] = useState([""]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const id = String(Date.now());
    const newRecipe = {
      idMeal: id,
      strMeal: title || "Untitled",
      strMealThumb: image || "https://via.placeholder.com/600x400?text=Recipe",
      __ingredients: ingredients.filter(Boolean).map((n) => ({ name: n, measure: "" })),
      __steps: instructions.filter(Boolean),
      __effort: "moderate",
      strCategory: "User",
      strArea: "Custom",
      strInstructions: instructions.join("\n"),
      _meta: { prepTime, cookTime, servings }
    };
    onAdd(newRecipe);
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white p-4 md:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4 max-w-3xl mx-auto">
      <div className="flex items-start justify-between">
        <button type="button" onClick={() => window.history.back()} className="text-sm underline">← Back</button>
      </div>
      <h2 className="text-xl font-semibold">Add New Recipe</h2>
      <input type="text" placeholder="Recipe title" value={title} onChange={(e) => setTitle(e.target.value)} className="w-full border rounded-lg p-2" />
      <div className="grid md:grid-cols-2 gap-2 items-center">
      <input type="url" placeholder="Image URL" value={image} onChange={(e) => setImage(e.target.value)} className="w-full border rounded-lg p-2" />
        <input
          type="file"
          accept="image/*"
          onChange={(e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => setImage(String(reader.result || ""));
            reader.readAsDataURL(file);
          }}
          className="w-full border rounded-lg p-2 bg-white"
        />
      </div>
      {image && (
        <img src={image} alt="Selected preview" className="w-full max-h-64 object-cover rounded-lg border" />
      )}
      <div className="grid grid-cols-3 gap-2">
        <input type="text" placeholder="Prep time" value={prepTime} onChange={(e) => setPrepTime(e.target.value)} className="border rounded-lg p-2" />
        <input type="text" placeholder="Cook time" value={cookTime} onChange={(e) => setCookTime(e.target.value)} className="border rounded-lg p-2" />
        <input type="text" placeholder="Servings" value={servings} onChange={(e) => setServings(e.target.value)} className="border rounded-lg p-2" />
      </div>
      <div>
        <label className="block font-semibold mb-1">Ingredients</label>
        {ingredients.map((ing, idx) => (
          <input key={idx} type="text" value={ing} onChange={(e) => setIngredients(ingredients.map((i, j) => (j === idx ? e.target.value : i)))} className="w-full border rounded-lg p-2 mb-2" />
        ))}
        <button type="button" onClick={() => setIngredients([...ingredients, ""]) } className="text-blue-600 text-sm">+ Add ingredient</button>
      </div>
      <div>
        <label className="block font-semibold mb-1">Instructions</label>
        {instructions.map((step, idx) => (
          <textarea key={idx} value={step} onChange={(e) => setInstructions(instructions.map((s, j) => (j === idx ? e.target.value : s)))} className="w-full border rounded-lg p-2 mb-2" />
        ))}
        <button type="button" onClick={() => setInstructions([...instructions, ""]) } className="text-blue-600 text-sm">+ Add step</button>
      </div>
      <div className="flex gap-2">
        <button type="submit" className="bg-green-500 text-white px-4 py-2 rounded-lg">Save Recipe</button>
        <button type="button" onClick={() => window.history.back()} className="px-4 py-2 rounded-lg border">Cancel</button>
      </div>
    </form>
  );
}

function DetailsModal({ meal, onClose, onFav, isFav, avoid, onSurprise }) {
  // focus trap / esc close
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ingredients = meal.__ingredients || [];
  const avoidSet = new Set(
    (avoid || "")
      .toLowerCase()
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)
  );

  return (
    <div className="fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={onClose} />
      <div className="absolute inset-0 flex items-start md:items-center justify-center p-4 overflow-auto">
        <div className="w-full max-w-3xl bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden animate-scale-in">
          <div className="relative">
            <img src={meal.strMealThumb} alt={meal.strMeal} className="w-full max-h-72 object-cover" />
            <button
              onClick={onClose}
              className="absolute top-3 right-3 px-3 py-1 rounded-full bg-white/90 border border-slate-200 shadow"
            >
              ✕ Close
            </button>
          </div>
          <div className="p-4 md:p-6">
            <div className="flex items-start gap-3">
              <h3 className="text-xl md:text-2xl font-semibold flex-1">{meal.strMeal}</h3>
              <button onClick={onFav} className="text-2xl" title={isFav ? "Remove favorite" : "Save favorite"}>
                {isFav ? "❤️" : "🤍"}
              </button>
            </div>
            <div className="mt-2 text-sm text-slate-600 flex flex-wrap gap-2">
              <Badge>{meal.strCategory}</Badge>
              <Badge>{meal.strArea}</Badge>
              <Badge>{prettyEffort(meal.__effort)}</Badge>
              {meal.strTags && meal.strTags.split(",").slice(0,3).map((t) => <Badge key={t}>#{t}</Badge>)}
            </div>

            <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div className="p-2 rounded-lg border border-slate-200 bg-slate-50">⏱ Prep: ~15m</div>
              <div className="p-2 rounded-lg border border-slate-200 bg-slate-50">🍳 Cook: ~30m</div>
              <div className="p-2 rounded-lg border border-slate-200 bg-slate-50">👥 Servings: 2-3</div>
              <div className="p-2 rounded-lg border border-slate-200 bg-slate-50">🎯 Difficulty: {meal.__effort === 'quick' ? 'Easy' : meal.__effort === 'moderate' ? 'Medium' : 'Hard'}</div>
            </div>

            <section className="mt-6 grid md:grid-cols-2 gap-6">
              <div>
                <h4 className="font-semibold mb-2">Ingredients</h4>
                <ul className="list-disc pl-5 space-y-1 text-sm">
                  {ingredients.map((i, idx) => (
                    <li key={idx}>
                      <span className={`capitalize ${[...avoidSet].some((a) => i.name.includes(a)) ? 'bg-amber-100 px-1 rounded' : ''}`}>{i.name}</span>{i.measure ? ` — ${i.measure}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="font-semibold mb-2">Instructions</h4>
                <ol className="list-decimal pl-5 space-y-2 text-sm">
                  {meal.__steps.length > 0 ? (
                    meal.__steps.map((s, idx) => <li key={idx}>{s}</li>)
                  ) : (
                    <li>{meal.strInstructions}</li>
                  )}
                </ol>
              </div>
            </section>

            <div className="mt-6 flex flex-wrap gap-3">
              {meal.strSource && (
                <a href={meal.strSource} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">
                  📖 Source
                </a>
              )}
              {meal.strYoutube && (
                <a href={meal.strYoutube} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">
                  ▶️ YouTube
                </a>
              )}
              <button onClick={() => { try { const text = ingredients.map((i) => `${i.name}${i.measure ? ` — ${i.measure}` : ''}`).join('\n'); navigator.clipboard.writeText(text); } catch {} }} className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">📋 Copy Ingredients</button>
              <button onClick={onSurprise} className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">🔄 Surprise Me Again</button>
              <button onClick={() => window.print()} className="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">🖨️ Print</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Badge({ children }) {
  return <span className="text-[11px] px-2 py-1 rounded-full bg-slate-100 border border-slate-200">{children}</span>;
}

function Spinner({ tiny }) {
  return (
    <span className={tiny ? "h-3 w-3 inline-block" : "h-4 w-4 inline-block"}>
      <svg viewBox="0 0 24 24" className="animate-spin" xmlns="http://www.w3.org/2000/svg">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" opacity="0.25" />
        <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="4" fill="none" />
      </svg>
    </span>
  );
}

function prettyEffort(e) {
  if (e === "quick") return "Quick";
  if (e === "moderate") return "Moderate";
  if (e === "long") return "Leisurely";
  return e;
}

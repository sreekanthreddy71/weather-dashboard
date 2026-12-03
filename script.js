const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const SEARCH_URL = "https://geocoding-api.open-meteo.com/v1/search";

const home = { id: 1259312, name: "Proddatur", admin1: "Andhra Pradesh", country: "India", latitude: 14.7502, longitude: 78.54813 };
const featuredCities = [
  { id: 5128581, name: "New York", admin1: "New York", country: "United States", latitude: 40.71427, longitude: -74.00597 },
  { id: 2618425, name: "Copenhagen", admin1: "Capital Region", country: "Denmark", latitude: 55.67594, longitude: 12.56553 },
  { id: 1566083, name: "Ho Chi Minh City", country: "Vietnam", latitude: 10.82302, longitude: 106.62965 },
];

const el = (id) => document.getElementById(id);
const form = el("search-form");
const input = el("city-input");
const popover = el("search-popover");
const searchStatus = el("search-status");
const resultList = el("city-results");
const featured = el("featured");
const unitButtons = Array.from(document.querySelectorAll("[data-unit]"));

const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const hourLabel = new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: true, timeZone: "UTC" });
const fullDay = new Intl.DateTimeFormat("en-IN", { weekday: "long", timeZone: "UTC" });

let unit = "C";
try {
  if (localStorage.getItem("weather-temperature-unit") === "F") unit = "F";
} catch { /* The switch also works without local storage. */ }

const forecastCache = new Map();
const featuredWeather = new Map();
let displayedWeather;
let requestedCity = home;
let forecastController;
let loading = false;
let forecastError = false;
let searchController;
let searchTimer;
let searchResults = [];
let resultsQuery = "";
let selectedResult = -1;

function safe(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value ?? "").replace(/[&<>"']/g, (character) => entities[character]);
}

function cityName(place) {
  return place.id === home.id ? home.name : place.name;
}

function region(place) {
  return [...new Set([place.admin1, place.country].filter((name) => name && name !== cityName(place)))].join(", ");
}

function temp(value) {
  if (!Number.isFinite(value)) return "—";
  return `${Math.round(unit === "F" ? value * 1.8 + 32 : value)}°`;
}

function percent(value) {
  return Number.isFinite(value) ? `${Math.round(value)}%` : "—";
}

// Open-Meteo provides local ISO strings. Use UTC formatting to keep their
// local wall-clock time when the visitor is in a different time zone.
function localLabel(value, formatter) {
  if (!value) return "—";
  const date = new Date(`${value.includes("T") ? value : value + "T00:00"}Z`);
  return Number.isNaN(date.getTime()) ? "—" : formatter.format(date).toUpperCase();
}

function wind(current) {
  const speed = current.wind_speed_10m;
  if (!Number.isFinite(speed)) return "—";
  const points = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const angle = current.wind_direction_10m;
  const direction = speed > 0 && Number.isFinite(angle) ? ` ${points[Math.round(angle / 45) % 8]}` : "";
  return `${Math.round(unit === "F" ? speed / 1.609344 : speed)} ${unit === "F" ? "mph" : "km/h"}${direction}`;
}

function conditions(code, daylight = 1) {
  const night = daylight === 0;
  if (code === 0) return [night ? "Clear night" : "Clear sky", night ? "moon" : "sun", "Clear"];
  if (code === 1) return [night ? "Mostly clear night" : "Mostly sunny", night ? "partly-night" : "partly-cloudy", "Mostly clear"];
  if (code === 2) return ["Partly cloudy", night ? "partly-night" : "partly-cloudy", "Partly cloudy"];
  if (code === 3) return ["Overcast", "cloudy", "Overcast"];
  if (code === 45 || code === 48) return ["Fog", "fog", "Fog"];
  if ([51, 53, 55, 56, 57].includes(code)) return ["Drizzle", "drizzle", "Drizzle"];
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return ["Rain", "rain", "Rain"];
  if ([71, 73, 75, 77, 85, 86].includes(code)) return ["Snow", "snow", "Snow"];
  if ([95, 96, 99].includes(code)) return ["Thunderstorms", "storm", "Storms"];
  return ["Conditions unavailable", "cloudy", "Unavailable"];
}

function icon(name, className = "") {
  return `<img class="weather-icon ${className}" src="assets/${name}.webp" alt="" draggable="false">`;
}

async function getJson(base, parameters, signal) {
  const timeout = AbortSignal.timeout(10000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(`${base}?${new URLSearchParams(parameters)}`, {
    signal: requestSignal,
    credentials: "omit",
  });
  if (!response.ok) throw new Error(`Weather service returned ${response.status}`);
  const data = await response.json();
  if (data.error) throw new Error("Weather service could not complete the request");
  return data;
}

async function forecast(place, signal) {
  const key = `${place.latitude},${place.longitude}`;
  const cached = forecastCache.get(key);
  if (cached && Date.now() - cached.savedAt < 5 * 60 * 1000) return cached.data;

  const data = await getJson(FORECAST_URL, {
    latitude: place.latitude,
    longitude: place.longitude,
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m,wind_direction_10m",
    hourly: "temperature_2m,weather_code,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max",
    timezone: "auto",
    forecast_days: 5,
  }, signal);

  if (!Number.isFinite(data.current?.temperature_2m) || !data.current?.time ||
      !data.hourly?.time?.length || !data.daily?.time?.length) {
    throw new Error("No forecast was returned");
  }
  forecastCache.set(key, { data, savedAt: Date.now() });
  return data;
}

function renderCurrent(place, { current, daily }) {
  const [label, art] = conditions(current.weather_code, current.is_day);
  el("updated-at").textContent = `As of ${localLabel(current.time, clock)}`;
  el("current").innerHTML = `
    <article class="panel current-card">
      <div class="current-place">
        <h1>${safe(cityName(place))}</h1>
        <p class="muted">${safe(region(place))}</p>
      </div>
      <div class="hero-reading">
        <div>
          <div class="hero-temperature">${temp(current.temperature_2m)}</div>
          <p class="hero-condition">${label}</p>
        </div>
        ${icon(art, "hero-icon")}
      </div>
      <div class="current-stats">
        <div><span>Feels like</span><strong>${temp(current.apparent_temperature)}</strong></div>
        <div><span>Wind</span><strong>${wind(current)}</strong></div>
        <div><span>Low / High</span><strong>${temp(daily.temperature_2m_min?.[0])} / ${temp(daily.temperature_2m_max?.[0])}</strong></div>
      </div>
    </article>`;
}

function renderHourly({ current, hourly }) {
  const next = hourly.time.findIndex((time) => time > current.time);
  const rows = next < 0 ? [] : hourly.time.slice(next, next + 24).filter((_, index) => index % 3 === 0);
  el("hourly").innerHTML = rows.map((time, index) => {
    const offset = next + index * 3;
    const [label, art, shortLabel] = conditions(hourly.weather_code?.[offset], hourly.is_day?.[offset]);
    return `
      <article class="panel hour-card" aria-label="${localLabel(time, fullDay)}, ${localLabel(time, hourLabel)}, ${label}, ${temp(hourly.temperature_2m?.[offset])}">
        <time datetime="${safe(time)}">${localLabel(time, hourLabel)}</time>
        ${icon(art)}
        <strong>${temp(hourly.temperature_2m?.[offset])}</strong>
        <span>${shortLabel}</span>
      </article>`;
  }).join("") || '<p class="panel empty-panel">Hourly forecast unavailable.</p>';
}

function renderDaily({ daily }) {
  const lows = daily.temperature_2m_min ?? [];
  const highs = daily.temperature_2m_max ?? [];
  const values = [...lows, ...highs].filter(Number.isFinite);
  const min = Math.min(...values);
  const span = Math.max(1, Math.max(...values) - min);

  el("daily").innerHTML = daily.time.map((day, index) => {
    const [label, art, shortLabel] = conditions(daily.weather_code?.[index]);
    const low = lows[index];
    const high = highs[index];
    const bar = Number.isFinite(low) && Number.isFinite(high)
      ? `<span class="range-fill" style="--start:${100 * (low - min) / span}%;--length:${100 * (high - low) / span}%"></span>`
      : "";
    return `
      <article class="panel day-row">
        <time datetime="${safe(day)}">${index === 0 ? "Today" : localLabel(day, weekday).toLowerCase()}</time>
        <div class="day-condition" aria-label="${label}">${icon(art)}<span>${shortLabel}</span></div>
        <span class="day-low" aria-label="Low ${temp(low)}">${temp(low)}</span>
        <span class="range-track" aria-hidden="true">${bar}</span>
        <strong aria-label="High ${temp(high)}">${temp(high)}</strong>
      </article>`;
  }).join("");
}

function renderDetails({ current, daily }) {
  const details = [
    ["humidity", "Humidity", percent(current.relative_humidity_2m)],
    ["rain", "Peak precipitation chance", percent(daily.precipitation_probability_max?.[0])],
    ["sunrise", "Sunrise", localLabel(daily.sunrise?.[0], clock)],
    ["sunset", "Sunset", localLabel(daily.sunset?.[0], clock)],
  ];
  el("details").innerHTML = details.map(([name, label, value]) => `
    <article class="panel detail-card">
      <img src="assets/${name}.webp" alt="">
      <div><p>${label}</p><strong>${value}</strong></div>
    </article>`).join("");
}

function renderFeatured() {
  if (!featured.children.length) {
    for (const place of featuredCities) {
      const button = document.createElement("button");
      button.className = "panel city-card";
      button.type = "button";
      button.innerHTML = `
        <span class="city-info">
          <span class="city-country">${safe(place.country)}</span>
          <strong>${safe(place.name)}</strong>
          <span class="city-condition"></span>
        </span>
        <span class="city-reading"></span>`;
      button.addEventListener("click", () => {
        closeSearch();
        input.value = "";
        showCity(place);
      });
      featured.append(button);
    }
  }

  featuredCities.forEach((place, index) => {
    const button = featured.children[index];
    const sample = featuredWeather.get(place.id);
    const current = sample?.current ?? (displayedWeather?.place.id === place.id ? displayedWeather.data.current : null);
    const [label, art] = current ? conditions(current.weather_code, current.is_day) : [];
    button.querySelector(".city-condition").textContent = label ?? (sample === null ? "Weather unavailable" : "Loading weather…");
    button.querySelector(".city-reading").innerHTML = current
      ? `${icon(art)}<strong>${temp(current.temperature_2m)}</strong>`
      : '<span class="city-missing" aria-hidden="true">—</span>';
    if (displayedWeather?.place.id === place.id && !loading) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  });
}

function paintForecast() {
  const panelIds = ["current", "hourly", "daily", "details"];
  panelIds.forEach((id) => el(id).setAttribute("aria-busy", String(loading)));

  if (loading) {
    el("updated-at").textContent = "";
    el("current").innerHTML = `
      <article class="panel current-card current-loading">
        <div class="current-place"><h1>${safe(cityName(requestedCity))}</h1><p class="muted">${safe(region(requestedCity))}</p></div>
        <div class="loading-message"><span class="spinner" aria-hidden="true"></span> Loading weather…</div>
        <div class="skeleton skeleton-line" aria-hidden="true"></div>
      </article>`;
    el("hourly").innerHTML = '<div class="panel skeleton hour-card" aria-hidden="true"></div>'.repeat(8);
    el("daily").innerHTML = '<div class="panel skeleton day-row" aria-hidden="true"></div>'.repeat(5);
    el("details").innerHTML = '<div class="panel skeleton detail-card" aria-hidden="true"></div>'.repeat(4);
  } else if (displayedWeather) {
    const { place, data } = displayedWeather;
    renderCurrent(place, data);
    renderHourly(data);
    renderDaily(data);
    renderDetails(data);
  } else {
    el("updated-at").textContent = "";
    el("current").innerHTML = `
      <article class="panel current-card current-loading">
        <div class="current-place"><h1>${safe(cityName(requestedCity))}</h1><p class="muted">${safe(region(requestedCity))}</p></div>
        <p class="muted">Current conditions unavailable.</p>
      </article>`;
    el("hourly").innerHTML = '<p class="panel empty-panel">Hourly forecast unavailable.</p>';
    el("daily").innerHTML = '<p class="panel empty-panel">Daily forecast unavailable.</p>';
    el("details").innerHTML = '<p class="panel empty-panel">Weather details unavailable.</p>';
  }
  el("weather-notice").hidden = !forecastError;
}

async function showCity(place) {
  forecastController?.abort();
  const controller = new AbortController();
  forecastController = controller;
  requestedCity = place;
  forecastError = false;
  loading = true;
  el("weather-announcement").textContent = `Loading weather for ${cityName(place)}.`;
  paintForecast();
  renderFeatured();

  try {
    const data = await forecast(place, controller.signal);
    if (controller.signal.aborted) return;
    if (featuredCities.some((city) => city.id === place.id)) featuredWeather.set(place.id, data);
    displayedWeather = { place, data };
    el("weather-announcement").textContent = `Weather loaded for ${cityName(place)}.`;
  } catch {
    if (controller.signal.aborted) return;
    forecastError = true;
    el("weather-announcement").textContent = "";
    const previous = displayedWeather ? ` Showing the last forecast for ${cityName(displayedWeather.place)}.` : "";
    el("notice-text").textContent = `Couldn’t load weather for ${cityName(place)}.${previous}`;
  }

  loading = false;
  paintForecast();
  renderFeatured();
}

function updateUnits() {
  for (const button of unitButtons) button.setAttribute("aria-pressed", String(button.dataset.unit === unit));
}

function setSearchMessage(message) {
  popover.hidden = false;
  searchStatus.textContent = message;
  searchStatus.hidden = !message;
}

function resetSearchResults() {
  searchResults = [];
  resultsQuery = "";
  selectedResult = -1;
  resultList.replaceChildren();
  resultList.hidden = true;
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
}

function closeSearch() {
  clearTimeout(searchTimer);
  searchController?.abort();
  resetSearchResults();
  searchStatus.textContent = "";
  popover.hidden = true;
}

function showSearchResults(places, query) {
  searchResults = places;
  resultsQuery = query;
  resultList.innerHTML = places.map((place, index) => `
    <li id="city-option-${index}" role="option" aria-selected="false" data-index="${index}">
      <strong>${safe(cityName(place))}</strong><span>${safe(region(place))}</span>
    </li>`).join("");
  setSearchMessage("");
  resultList.hidden = false;
  input.setAttribute("aria-expanded", "true");
}

function chooseCity(place) {
  if (!place) return;
  closeSearch();
  input.value = "";
  showCity(place);
}

function selectResult(index) {
  const options = Array.from(resultList.children);
  selectedResult = (index + options.length) % options.length;
  options.forEach((option, i) => option.setAttribute("aria-selected", String(i === selectedResult)));
  const option = options[selectedResult];
  input.setAttribute("aria-activedescendant", option.id);
  option.scrollIntoView({ block: "nearest" });
}

async function searchCities(query, submitted = false) {
  searchController?.abort();
  resetSearchResults();
  const controller = new AbortController();
  searchController = controller;
  setSearchMessage("Searching for cities…");

  try {
    const { results } = await getJson(SEARCH_URL, { name: query, count: 7, language: "en", format: "json" }, controller.signal);
    if (controller.signal.aborted) return;
    const places = (results ?? []).filter((place) =>
      place.name && Number.isFinite(place.latitude) && Number.isFinite(place.longitude));
    if (places.length === 0) {
      setSearchMessage(`No cities found for “${query}”. Try a different spelling or nearby city.`);
      return;
    }
    if (submitted && places.length === 1) chooseCity(places[0]);
    else showSearchResults(places, query);
  } catch {
    if (!controller.signal.aborted) setSearchMessage("City search is unavailable. Try your search again.");
  }
}

input.addEventListener("input", () => {
  closeSearch();
  const query = input.value.trim();
  if (query.length >= 2) searchTimer = setTimeout(() => searchCities(query), 320);
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = input.value.trim();
  if (query.length < 2) {
    setSearchMessage("Enter at least two characters.");
    input.focus();
  } else if (resultsQuery === query && searchResults.length) {
    chooseCity(searchResults[selectedResult < 0 ? 0 : selectedResult]);
  } else {
    clearTimeout(searchTimer);
    input.focus();
    searchCities(query, true);
  }
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !popover.hidden) {
    event.preventDefault();
    closeSearch();
  }
  if (searchResults.length && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    event.preventDefault();
    selectResult(selectedResult < 0 && event.key === "ArrowUp" ? searchResults.length - 1
      : selectedResult + (event.key === "ArrowDown" ? 1 : -1));
  }
});

resultList.addEventListener("mousedown", (event) => event.preventDefault());
resultList.addEventListener("click", (event) => {
  const option = event.target.closest("[data-index]");
  if (option) chooseCity(searchResults[Number(option.dataset.index)]);
});

const searchArea = form.parentElement;
document.addEventListener("pointerdown", (event) => {
  if (!searchArea.contains(event.target)) closeSearch();
});
searchArea.addEventListener("focusout", (event) => {
  if (event.relatedTarget && !searchArea.contains(event.relatedTarget)) closeSearch();
});

el("retry").addEventListener("click", () => showCity(requestedCity));
for (const button of unitButtons) {
  button.addEventListener("click", () => {
    unit = button.dataset.unit;
    try {
      localStorage.setItem("weather-temperature-unit", unit);
    } catch { /* The current view still uses the selected unit. */ }
    updateUnits();
    if (!loading) paintForecast();
    renderFeatured();
  });
}

updateUnits();
showCity(home);
for (const place of featuredCities) {
  forecast(place)
    .then((data) => featuredWeather.set(place.id, data))
    .catch(() => featuredWeather.set(place.id, null))
    .finally(renderFeatured);
}

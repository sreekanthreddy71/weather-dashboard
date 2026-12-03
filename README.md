# Weather Dashboard

A responsive weather app built with HTML, CSS, and vanilla JavaScript. It opens to Proddatur, Andhra Pradesh, and lets you search for cities worldwide. Weather data comes from Open-Meteo and requires no API key.

## Features

- Search for cities with location suggestions and keyboard navigation.
- View current temperature, feels-like temperature, wind, humidity, and precipitation chance.
- Check the next 24 hours at three-hour intervals and see the five-day forecast with daily highs and lows.
- See local sunrise and sunset times and switch between Celsius and Fahrenheit.
- Open featured city forecasts from a dashboard that adapts to desktop and mobile screens.
- See loading and error messages, with a retry button if a forecast fails to load.

## Run locally

1. Download or clone this repository and open the project folder in VS Code.
2. Install the **Live Server** extension if you don't already have it.
3. Right-click `index.html` and select **Open with Live Server**.

An internet connection is required to search cities and fetch forecasts.

## Data sources

- Weather forecasts from [Open-Meteo](https://open-meteo.com/).
- Location data from [GeoNames](https://www.geonames.org/) through Open-Meteo geocoding.

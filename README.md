# Neeru

How much water a field needs today. Outline a field anywhere on the map and the app works out crop water requirement (ETc) for each day of the season, for today, and for the next 7 days. The crop does not have to be known.

It runs entirely in the browser. There is no server, no login and no API key.

## Method

ETc = (Kcb + Ke) × ET0

| Part | How |
|---|---|
| ET0 | FAO-56 Penman-Monteith, from hourly ECMWF weather (Open-Meteo) |
| Kcb | 1.44 × NDVI − 0.10 (Campos et al., 2010, Agricultural Water Management 98, 45–54), kept between 0 and 1.15 |
| NDVI | Sentinel-2 L2A, mean of the 10 m pixels inside the outline, cloud and haze removed, joined by straight lines between images |
| Ke | FAO-56 daily balance of the top 10 cm of soil (equations 71 to 77) |
| Irrigation | Dates marked by the user. Without dates, a field that stays green while rain alone would have left the root zone empty is treated as irrigated |

The equation, soil, irrigation rule and ET0 correction can be changed for each field.

## What has been checked

- ET0 code against FAO-56 Examples 17 and 18.
- ET0 from this weather source against Coimbatore airport observations with NASA POWER solar radiation, 1,439 days from 2023 to 2026: 4.78 against 4.92 mm/day, RMSE 0.60 mm/day.
- NDVI against Google Earth Engine for the same dates at one field: mean difference 0.000, RMSE 0.008.

**ETc has not been validated against measured ETc.** Use "Check with measurements" in the app to compare it with lysimeter, flux tower or soil moisture data. The app reports RMSE, bias, R² and NSE and can fit a local equation.

## Limits

- In the monsoon there can be weeks without a clear image. The last greenness is held and the app says how old it is.
- Evaporation from standing water and seepage in flooded rice are not seen by NDVI. The flooded rice setting keeps the factor at 1.05 or more and does not add seepage.
- Fields smaller than about a third of an acre have few 10 m pixels that are not mixed with the surroundings.

## Survey numbers

`public/places/index.json` lists district, block and village. Each village has one file with the outline of every survey number and sub-division. No owner details are kept. Periyapodu (Anaimalai block, Coimbatore) is loaded: 1,054 survey numbers, 3,251 sub-divisions. Areas are worked out from the outlines. These lines are for finding a field and are not a legal boundary.

To add a village, put its file in `public/places/` and one line in `index.json`. In the file, `o` is a corner in longitude and latitude, and each outline is a list of steps from it in millionths of a degree.

## Data

Copernicus Sentinel-2 through Microsoft Planetary Computer. Weather from Open-Meteo (CC BY 4.0, free for non-commercial use). Imagery from Esri, Maxar and Earthstar Geographics. Place search from Photon, using OpenStreetMap.

## Work on it

```
npm install
npm run dev     # open the app while editing
npm test        # calculation checks
npm run build   # makes dist/
```

Every push to `main` builds and publishes the app through GitHub Actions.

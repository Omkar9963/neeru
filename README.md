# Crop Water Requirement DSS

Decision support system for crop water requirement. Choose a field, enter the sowing date (or a start and end date) and, if known, the irrigation dates. The app gives daily reference ET (ET0) and crop ET (ETc) for the field and for every 10 m Sentinel-2 pixel in it, cut at the field boundary, up to today and for the next 7 days.

Live: https://omkar9963.github.io/neeru/

It runs entirely in the browser. There is no server, no login and no API key.

## Method

ETc = (Kcb + Ke) x ET0, for each pixel and each day.

| Part | How |
|---|---|
| ET0 | FAO-56 Penman-Monteith from hourly ECMWF weather (Open-Meteo). The weather grid is about 9 km, so ET0 is one value for the whole field |
| Kcb | 1.44 x NDVI - 0.10 (Campos et al., 2010, Agricultural Water Management 98, 45-54), kept between 0 and 1.15 |
| NDVI | Sentinel-2 L2A on its own 10 m UTM grid. Pixels on the boundary are cut to it and count by the part inside the field. Clouds and haze are removed and the days between images are joined by straight lines |
| Sowing date | Images before sowing are dropped and the season starts from bare soil (NDVI 0.15) |
| Ke | FAO-56 daily balance of the top 10 cm of soil (equations 71 to 77), loam |
| Irrigation | Dates entered by the user. Without dates, or before the first one, a field that stays green while rain alone would have left the root zone empty is treated as irrigated |

The field value is the area-weighted mean of its pixels. Fields wider than about 950 m use larger squares of 20 m or more.

## What has been checked

- ET0 code against FAO-56 Examples 17 and 18.
- ET0 from this weather source against Coimbatore airport observations with NASA POWER solar radiation, 1,439 days from 2023 to 2026: 4.78 against 4.92 mm/day, RMSE 0.60 mm/day.
- NDVI against Google Earth Engine for the same dates at one field: mean difference 0.000, RMSE 0.008.
- Pixel values are the original satellite pixels, not resampled ones.

**ETc has not been validated against measured ETc.** Use "Compare with measured ETc" in the app. It reports RMSE, bias, R2 and NSE.

## Limits

- In the monsoon there can be weeks without a clear image. The last greenness is then held.
- Flooded paddy: early values are too low, because NDVI does not see evaporation from standing water. Seepage is not included.
- Pixels on the boundary also see some of the land next to the field. Very small fields consist mostly of such pixels.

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

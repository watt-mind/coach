# Syncing Data to Coach Watts

This guide explains how to sync third-party data—including activities, wellness metrics, and nutrition logs—to Coach Watts via our OAuth 2.0 API.

## Core Scopes

To write data, your application must request the following scopes during the authorization flow:

| Scope             | Resource       | Access Provided                                  |
| :---------------- | :------------- | :----------------------------------------------- |
| `workout:write`   | **Activities** | Upload .FIT files and manage workouts.           |
| `health:write`    | **Wellness**   | Log daily metrics like HRV, Sleep, and Weight.   |
| `nutrition:write` | **Nutrition**  | Log calories, macros, and individual meal items. |
| `profile:write`   | **Profile**    | Update core athlete metrics (Weight, FTP).       |

---

## Manual activities

Send `title`, `date` and `durationSec` to `POST /api/workouts/manual` with the `workout:write` scope. You can include a `clientId` UUID. Reuse it for retries of one request. Coach Watts returns the saved workout for this athlete, even when requests arrive together. Use a new UUID for each new activity. Without a UUID each request creates an activity as before.

## 1. Activities (FIT Files)

Coach Watts is built to process high-resolution training data. We recommend uploading original `.fit` files whenever possible.

- **Endpoint:** `POST /api/workouts/upload-fit`
- **Content-Type:** `multipart/form-data`

### Request Fields

| Field      | Type       | Description                                                                                                                                                  |
| :--------- | :--------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file`     | **Binary** | The `.fit` file to process.                                                                                                                                  |
| `metadata` | **String** | (Optional) A JSON string containing any raw data you wish to preserve in our `rawJson` column. With several files, send one part per file in the same order. |

### Example (cURL)

```bash
curl -X POST https://coachwatts.com/api/workouts/upload-fit \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -F "file=@workout.fit" \
  -F 'metadata={"app_version": "1.2.0", "device_id": "XYZ-99"}'
```

### Checking for an Earlier Upload

A file with the same bytes is stored only once per athlete, so repeating an upload is safe. To check first, send the same request, file included, with the extra field `confirmOnly=true`. It needs only `workout:write`, and nothing is stored or imported. `results.items[].state` tells what is known about the file:

| State     | Meaning                                                               |
| :-------- | :-------------------------------------------------------------------- |
| `stored`  | It is imported. `workoutId` holds the workout.                        |
| `queued`  | It was received and is still being imported.                          |
| `failed`  | It was received, but holds no readable activity.                      |
| `unknown` | Not held, for example never sent, or the athlete deleted the workout. |

The check compares the file itself. It does not tell whether the same activity arrived from another service.

---

## 2. Wellness Metrics

Use this endpoint to sync daily health indicators. Coach Watts uses these to adjust the athlete's recovery capacity scores.

- **Endpoint:** `POST /api/wellness`
- **Content-Type:** `application/json`

### Payload Schema

| Field         | Type        | Description                                           |
| :------------ | :---------- | :---------------------------------------------------- |
| `date`        | **String**  | **Required.** YYYY-MM-DD or ISO 8601.                 |
| `hrv`         | **Number**  | Heart Rate Variability (ms).                          |
| `restingHr`   | **Integer** | Resting Heart Rate (bpm).                             |
| `sleepHours`  | **Number**  | Total sleep duration in hours.                        |
| `sleepSecs`   | **Integer** | Total sleep duration in seconds.                      |
| `weight`      | **Number**  | Body weight in kilograms (kg).                        |
| `bodyFat`     | **Number**  | Body fat percentage (%).                              |
| `spO2`        | **Number**  | Blood oxygen saturation (%).                          |
| `skinTemp`    | **Number**  | Skin temperature deviation (Celsius).                 |
| `respiration` | **Number**  | Respiratory rate (breaths per minute).                |
| `vo2max`      | **Number**  | Estimated VO2 Max.                                    |
| `systolic`    | **Integer** | Systolic blood pressure (mmHg).                       |
| `diastolic`   | **Integer** | Diastolic blood pressure (mmHg).                      |
| `rawJson`     | **Object**  | (Optional) Your raw payload for historical reference. |

### Sleep Stages

For higher resolution sleep analysis, you can provide the duration of individual sleep stages in seconds:

| Field            | Type        | Description                         |
| :--------------- | :---------- | :---------------------------------- |
| `sleepDeepSecs`  | **Integer** | Duration of Deep sleep in seconds.  |
| `sleepRemSecs`   | **Integer** | Duration of REM sleep in seconds.   |
| `sleepLightSecs` | **Integer** | Duration of Light sleep in seconds. |
| `sleepAwakeSecs` | **Integer** | Duration of Awake time in seconds.  |

### Example

```json
{
  "date": "2026-02-15",
  "hrv": 72,
  "restingHr": 48,
  "sleepSecs": 29520,
  "sleepDeepSecs": 7200,
  "sleepRemSecs": 5400,
  "sleepLightSecs": 16920,
  "sleepAwakeSecs": 1800,
  "weight": 74.5,
  "spO2": 98.5,
  "skinTemp": -0.2,
  "respiration": 14.5,
  "vo2max": 54.2,
  "rawJson": { "original_source": "Oura" }
}
```

---

## 3. Nutrition & Fueling

Generate a fresh `items[].id` UUID for each snack, even when two snacks are identical. Reuse it on a retry for the same date. An upload with item IDs appends new items, including for API-key clients. The first occurrence of an ID wins within one upload. A replay with unchanged values keeps the stored item, also when the athlete edited it in Coach Watts, and still applies any supplied daily totals. Sending an ID again with changed values corrects that item: only the values you changed since your last upload are applied, and day totals follow. Fields you leave out stay. Items uploaded by another app, or synced by a food provider, are not changed. Null and non-UUID IDs are treated as missing. Without any item IDs, an upload with an API key replaces the food that the same key sent before for the meals it names. Food logged by hand and food of other keys stay.

When you send daily totals, also send a `requestId`. Reuse it when you repeat the same upload after a timeout or an error: the upload is then applied only once, and totals that changed in between stay. A repeated upload is recognized for 7 days. Use a new `requestId` for each correction, also one with lower totals. Without a `requestId`, a repeated upload applies its totals again.

Nutrition sync is critical for our **Metabolic Wave** engine. We use exact timestamps to calculate glycogen availability for future workouts.

- **Endpoint:** `POST /api/nutrition`
- **Content-Type:** `application/json`

### Flat Timeline Sync

Instead of categorizing items into "Breakfast" or "Dinner," send a flat list of items with their exact consumption time. Coach Watts will automatically bucket them based on the user's custom meal windows.

### Payload Schema

| Field       | Type        | Description                                     |
| :---------- | :---------- | :---------------------------------------------- |
| `date`      | **String**  | **Required.** YYYY-MM-DD or ISO 8601.           |
| `requestId` | **String**  | (Optional) ID of this upload, for safe retries. |
| `items`     | **Array**   | List of food items (see below).                 |
| `calories`  | **Integer** | (Optional) Override for total daily calories.   |
| `carbs`     | **Number**  | (Optional) Override for total daily carbs.      |
| `protein`   | **Number**  | (Optional) Override for total daily protein.    |
| `fat`       | **Number**  | (Optional) Override for total daily fat.        |
| `waterMl`   | **Integer** | Total fluid intake for the day in milliliters.  |
| `rawJson`   | **Object**  | (Optional) Your raw payload for reference.      |

#### Food Item Object

| Field            | Type       | Description                                                     |
| :--------------- | :--------- | :-------------------------------------------------------------- |
| `name`           | **String** | (Optional) Name of the food/meal. Defaults to `Unknown item`.   |
| `id`             | **String** | Optional UUID for retrying or correcting this item on its day.  |
| `logged_at`      | **String** | **Required.** ISO 8601 timestamp of consumption.                |
| `calories`       | **Number** | Energy content in kcal.                                         |
| `carbs`          | **Number** | Carbohydrates in grams.                                         |
| `protein`        | **Number** | Protein in grams.                                               |
| `fat`            | **Number** | Fat in grams.                                                   |
| `meal`           | **String** | (Optional) `BREAKFAST`, `LUNCH`, `DINNER`, `SNACK`, `OTHER`.    |
| `absorptionType` | **Enum**   | `RAPID`, `FAST`, `BALANCED`, `DENSE`. (Defaults to `BALANCED`). |

### Example

```json
{
  "date": "2026-02-15",
  "items": [
    {
      "name": "Pre-Ride Gel",
      "carbs": 25,
      "logged_at": "2026-02-15T06:00:00Z",
      "absorptionType": "RAPID"
    }
  ],
  "rawJson": { "original_app": "MyFitnessPal" }
}
```

_Note: If you provide `items`, Coach Watts will automatically calculate daily macro totals for the athlete._

---

## General Principles

### **1. Raw Data Preservation (`rawJson`)**

We encourage developers to send their data exactly as it appears in their own system via the `rawJson` field (or `metadata` for files). We store this data alongside the processed records so we can re-parse or enhance the integration as our metabolic engine evolves.

### **2. Idempotency**

All sync endpoints use an **upsert** logic based on the `date` (for wellness/nutrition) or `hash` (for files). Sending the same data multiple times will update the existing record rather than creating duplicates.

### **3. Timezones**

Always send timestamps in **ISO 8601 with timezone offsets** (e.g., `2026-02-15T08:00:00+01:00`). A food `logged_at` without an offset is read as the athlete's local time. For daily aggregates (the `date` field), use the user's local calendar date.

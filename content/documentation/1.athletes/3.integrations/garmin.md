---
title: Garmin Integration
description: Sync high-fidelity training and wellness data (HRV, Sleep, Stress) from Garmin Connect.
---

[Garmin Connect](https://connect.garmin.com) provides high-fidelity training and wellness data. While you can sync activities via Strava, connecting Garmin directly gives Coach Watts access to advanced recovery metrics.

## Setup Guide

1. Go to **Settings → Apps** on the Dashboard.
2. Select **Garmin** and follow the authorization prompt.

## Why Connect Garmin?

- **Heart Rate Variability (HRV)**: We use your overnight HRV to calculate your daily **Recovery Status**.
- **Sleep Quality**: Detailed sleep stages help the AI adjust your training intensity.
- **Stress Levels**: Daily stress trends provide context for your overall fatigue.

::alert{type="success"}
Tip: For the best AI recommendations, wear your Garmin watch while sleeping to capture nightly recovery metrics.
::

## Send Planned Workouts to Your Garmin

1. Open a planned workout that has steps and choose **Publish**.
2. Choose **Garmin**. The workout goes to your Garmin Connect calendar on its planned day.
3. Sync your watch or bike computer. On the day, the device offers the workout with its steps and targets.

Coach Watts keeps a workout you sent up to date: if you or the coach change it, move it or delete it, Garmin follows within about 15 minutes. Sync the device again before you start.

- A single target such as 200 W arrives as a small range around it, because Garmin devices work with ranges.
- Strength workouts can't be sent to Garmin yet.
- If Intervals.icu already sends your planned workouts to Garmin, use only one of the two, or you will see each workout twice.

If Coach Watts says that Garmin does not allow adding workouts, allow it for Coach Watts in Garmin Connect, or connect Garmin again under **Settings → Apps**.

## Troubleshooting

### Wellness data missing but activities sync

- Wear the watch overnight for HRV and sleep data
- Confirm wellness permissions were granted during OAuth
- Garmin wellness syncs separately from activities — click **Sync** after waking

### Connection expired

Garmin tokens expire periodically. If data stops syncing, go to **Settings → Apps** and reconnect Garmin.

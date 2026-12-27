import { adaptiveSport } from '../../shared/adaptive-sports'

// Standardized Activity Types used across the platform
// These should match the keys in app/utils/activity-types.ts where possible
// or be standard types recognizable by other platforms (Intervals.icu, Strava)

export const WHOOP_SPORT_MAP: Record<number, string> = {
  [-1]: 'Other', // Activity
  0: 'Run',
  1: 'Ride', // Cycling
  16: 'Baseball',
  17: 'Basketball',
  18: 'Rowing',
  19: 'Fencing',
  20: 'Field Hockey',
  21: 'Football', // American Football likely
  22: 'Golf',
  24: 'Ice Hockey',
  25: 'Lacrosse',
  27: 'Rugby',
  28: 'Sailing',
  29: 'AlpineSki', // Skiing
  30: 'Soccer',
  31: 'Softball',
  32: 'Squash',
  33: 'Swim',
  34: 'Tennis',
  35: 'Run', // Track & Field - mostly running?
  36: 'Volleyball',
  37: 'Swim', // Water Polo - or generic Swim? Or custom
  38: 'Wrestling',
  39: 'Boxing',
  42: 'Dance',
  43: 'Pilates',
  44: 'Yoga',
  45: 'WeightTraining',
  47: 'NordicSki', // Cross Country Skiing
  48: 'Crossfit', // Functional Fitness
  49: 'Run', // Duathlon - usually Run/Bike, difficult to map to single type.
  51: 'Gymnastics',
  52: 'Hike', // Hiking/Rucking
  53: 'Ride', // Horseback Riding - Wait, Horseback isn't Ride (Bike). Map to Other or HorsebackRiding
  55: 'Kayaking',
  56: 'Martial Arts',
  57: 'MountainBikeRide', // Mountain Biking
  59: 'WeightTraining', // Powerlifting
  60: 'RockClimbing',
  61: 'StandUpPaddling', // Paddleboarding
  62: 'Triathlon', // Difficult to map to single. Maybe 'Triathlon' type exists?
  63: 'Walk',
  64: 'Surfing',
  65: 'Elliptical',
  66: 'StairStepper', // Stairmaster
  70: 'Yoga', // Meditation - map to Yoga or separate? Intervals has 'Yoga' or 'Meditate'?
  71: 'Other',
  73: 'Swim', // Diving
  74: 'Other', // Operations - Tactical
  75: 'Other', // Operations - Medical
  76: 'Other', // Operations - Flying
  77: 'Other', // Operations - Water
  82: 'Frisbee', // Ultimate
  83: 'RockClimbing', // Climber
  84: 'Workout', // Jumping Rope - generic workout?
  85: 'Football', // Australian Football
  86: 'Skateboarding',
  87: 'Other', // Coaching
  88: 'IceBath', // Ice Bath - Recovery
  89: 'Commute', // Commuting - could be Walk or Ride.
  90: 'Other', // Gaming
  91: 'Snowboard',
  92: 'Motocross',
  93: 'Walk', // Caddying
  94: 'Run', // Obstacle Course Racing
  95: 'Other', // Motor Racing
  96: 'HIIT',
  97: 'VirtualRide', // Spin -> Indoor Cycling
  98: 'Martial Arts', // Jiu Jitsu
  99: 'Other', // Manual Labor
  100: 'Cricket',
  101: 'Pickleball',
  102: 'InlineSkate',
  103: 'Box Fitness', // Box Fitness
  104: 'Other', // Spikeball
  105: 'Wheelchair', // Wheelchair Pushing
  106: 'Tennis', // Paddle Tennis
  107: 'Barre',
  108: 'Other', // Stage Performance
  109: 'Other', // High Stress Work
  110: 'Run', // Parkour
  111: 'Football', // Gaelic Football
  112: 'Other', // Hurling/Camogie
  113: 'Other', // Circus Arts
  121: 'Massage', // Massage Therapy
  123: 'WeightTraining', // Strength Trainer
  125: 'Other', // Watching Sports
  126: 'VirtualRide', // Assault Bike
  127: 'Kickboxing',
  128: 'Yoga', // Stretching - often mapped to Yoga/Flexibility
  230: 'TableTennis',
  231: 'Badminton',
  232: 'Other', // Netball
  233: 'Sauna',
  234: 'Other', // Disc Golf
  235: 'Gardening', // Yard Work
  236: 'Recovery', // Air Compression
  237: 'Recovery', // Percussive Massage
  238: 'Other', // Paintball
  239: 'IceSkate',
  240: 'Handball',
  248: 'HIIT', // F45 Training
  249: 'Tennis', // Padel
  250: 'HIIT', // Barry's
  251: 'Other', // Dedicated Parenting
  252: 'Walk', // Stroller Walking
  253: 'Run', // Stroller Jogging
  254: 'Walk', // Toddlerwearing
  255: 'Walk', // Babywearing
  258: 'Barre', // Barre3
  259: 'Yoga', // Hot Yoga
  261: 'StairStepper', // Stadium Steps
  262: 'Other', // Polo
  263: 'Other', // Musical Performance
  264: 'Kitesurf', // Kite Boarding
  266: 'Walk', // Dog Walking
  267: 'WaterSki', // Water Skiing
  268: 'Wakeboard', // Wakeboarding
  269: 'Other', // Cooking
  270: 'Other', // Cleaning
  272: 'Other' // Public Speaking
}

// Helper to normalize unknown IDs
export function normalizeWhoopSport(sportId: number): string {
  return WHOOP_SPORT_MAP[sportId] || 'Other'
}

/** The workout types of https://cloud-api.wahooligan.com/#workout-types. Others become `Other`. */
const WAHOO_SPORT_MAP: Record<number, string> = {
  0: 'Ride',
  1: 'Run',
  2: 'Workout', // Fitness equipment
  3: 'Run', // Track
  4: 'Run', // Trail
  5: 'Run', // Treadmill
  6: 'Walk',
  7: 'Walk', // Speed walking
  8: 'Walk', // Nordic walking
  9: 'Hike',
  10: 'Hike', // Mountaineering
  11: 'Ride', // Cyclocross
  12: 'VirtualRide', // Indoor
  13: 'MountainBikeRide',
  14: 'Ride', // Recumbent
  15: 'Ride', // Road
  16: 'Ride', // Track
  18: 'Workout', // Fitness equipment
  19: 'Run', // Treadmill
  20: 'Elliptical',
  21: 'VirtualRide', // Exercise bike
  22: 'Rowing', // Rowing machine
  23: 'StairStepper', // Climber
  25: 'Swim', // Lap
  26: 'Swim', // Open water
  27: 'Snowboard',
  28: 'AlpineSki',
  29: 'AlpineSki', // Downhill
  30: 'NordicSki',
  32: 'IceSkate',
  33: 'InlineSkate',
  38: 'Kayaking',
  39: 'Rowing',
  40: 'Kitesurf',
  41: 'StandUpPaddling',
  42: 'Workout',
  43: 'Workout', // Cardio class
  44: 'StairStepper',
  46: 'Golf',
  49: 'VirtualRide', // Indoor cycling class
  56: 'Walk', // Treadmill
  61: 'VirtualRide', // Trainer
  64: 'Ride', // E-bike
  66: 'Yoga',
  67: 'Run', // Race
  68: 'VirtualRide',
  70: 'Handcycle',
  71: 'Run' // Indoor virtual
}

export function normalizeWahooSport(workoutTypeId: number): string {
  return WAHOO_SPORT_MAP[workoutTypeId] || 'Other'
}

/**
 * The skiing or snowboarding type of a provider's sport name, such as `CROSS_COUNTRY_SKIING_WS`,
 * `downhillSkiing` or `snowboarding`. Null for any other sport.
 */
export function normalizeSnowSport(name: string): string | null {
  const key = name.toUpperCase().replace(/[^A-Z]/g, '')
  // Water and jet skiing are other sports, and "skipping" has no snow in it.
  if (/WATER|JET/.test(key)) return null
  if (!key.includes('SKIING') && !/SKI(WS)?$/.test(key)) {
    return key.includes('SNOWBOARD') ? 'Snowboard' : null
  }

  if (key.includes('ROLLER')) return 'RollerSki'
  if (/VIRTUAL|INDOOR/.test(key)) return 'VirtualSki'
  if (/CROSSCOUNTRY|XC|NORDIC|SKATE/.test(key)) return 'NordicSki'
  if (/BACKCOUNTRY|TOURING/.test(key)) return 'BackcountrySki'
  return 'AlpineSki'
}

const adaptiveType = (name: string) => {
  const adaptive = adaptiveSport(name)
  if (!adaptive) return null
  return adaptive === 'wheelchair' ? 'Wheelchair' : 'Handcycle'
}

export function normalizePolarSport(sport: string, detailed?: string): string {
  const adaptive = adaptiveType(`${detailed || ''} ${sport}`)
  if (adaptive) return adaptive

  const snowSport = normalizeSnowSport(detailed || sport)
  if (snowSport) return snowSport

  // Use detailed info if available for better mapping
  if (detailed) {
    const d = detailed.toUpperCase()
    if (d.includes('RUNNING')) return 'Run'
    if (d.includes('CYCLING')) {
      if (d.includes('INDOOR')) return 'VirtualRide'
      if (d.includes('MOUNTAIN')) return 'MountainBikeRide'
      return 'Ride'
    }
    if (d.includes('SWIMMING')) return 'Swim'
    if (d.includes('STRENGTH')) return 'WeightTraining'
    if (d.includes('WALKING')) return 'Walk'
    if (d.includes('HIKING')) return 'Hike'
    if (d.includes('TENNIS')) return 'Tennis'
    if (d.includes('SOCCER')) return 'Soccer'
    if (d.includes('BASKETBALL')) return 'Basketball'
    if (d.includes('GOLF')) return 'Golf'
    if (d.includes('ROWING')) return 'Rowing'
    if (d.includes('YOGA')) return 'Yoga'
    if (d.includes('HIGH_INTENSITY')) return 'HIIT'
  }

  // Fallback to generic sport category
  switch (sport.toUpperCase()) {
    case 'RUNNING':
      return 'Run'
    case 'CYCLING':
      return 'Ride'
    case 'SWIMMING':
      return 'Swim'
    case 'WALKING':
      return 'Walk'
    case 'STRENGTH_TRAINING':
      return 'WeightTraining'
    default:
      return 'Other'
  }
}

export function normalizeGarminActivityType(activityType: string | null | undefined): string {
  const type = String(activityType || '')
    .trim()
    .toUpperCase()

  if (!type) return 'Other'

  const exactMap: Record<string, string> = {
    RUNNING: 'Run',
    TRAIL_RUNNING: 'TrailRun',
    VIRTUAL_RUN: 'VirtualRun',
    TREADMILL_RUNNING: 'Run',
    WALKING: 'Walk',
    HIKING: 'Hike',
    CYCLING: 'Ride',
    ROAD_BIKING: 'Ride',
    INDOOR_CYCLING: 'VirtualRide',
    MOUNTAIN_BIKING: 'MountainBikeRide',
    BMX: 'Ride',
    ROWING: 'Rowing',
    INDOOR_ROWING: 'Rowing',
    LAP_SWIMMING: 'Swim',
    OPEN_WATER_SWIMMING: 'Swim',
    STRENGTH_TRAINING: 'WeightTraining',
    ELLIPTICAL: 'Elliptical',
    YOGA: 'Yoga',
    PILATES: 'Pilates',
    TENNIS: 'Tennis',
    SOCCER: 'Soccer',
    AMERICAN_FOOTBALL: 'Football'
  }

  if (exactMap[type]) return exactMap[type]

  const adaptive = adaptiveType(type)
  if (adaptive) return adaptive

  const snowSport = normalizeSnowSport(type)
  if (snowSport) return snowSport

  // The change between two sports of a triathlon, such as SWIM_TO_BIKE_TRANSITION.
  if (type.includes('TRANSITION')) return 'Other'

  if (type.includes('BIK') || type.includes('CYCL')) {
    if (type.includes('MOUNTAIN')) return 'MountainBikeRide'
    if (type.includes('INDOOR') || type.includes('VIRTUAL')) return 'VirtualRide'
    return 'Ride'
  }

  if (type.includes('ROW')) return 'Rowing'
  if (type.includes('RUN')) return 'Run'
  if (type.includes('WALK')) return 'Walk'
  if (type.includes('HIK')) return 'Hike'
  if (type.includes('SWIM')) return 'Swim'
  if (type.includes('STRENGTH')) return 'WeightTraining'
  if (type.includes('ELLIPTICAL')) return 'Elliptical'
  if (type.includes('YOGA')) return 'Yoga'

  return 'Other'
}

/** FIT sports that are one of our types whatever their sub sport is. Others keep their name. */
const FIT_SPORT_MAP: Record<string, string> = {
  e_biking: 'EBikeRide',
  walking: 'Walk',
  hiking: 'Hike',
  mountaineering: 'Hike',
  snowshoeing: 'Hike',
  rowing: 'Rowing',
  kayaking: 'Kayaking',
  canoeing: 'Kayaking',
  paddling: 'Kayaking',
  stand_up_paddleboarding: 'StandUpPaddling',
  surfing: 'Surfing',
  rock_climbing: 'RockClimbing',
  floor_climbing: 'StairStepper',
  inline_skating: 'InlineSkate',
  ice_skating: 'IceSkate',
  hiit: 'HIIT',
  boxing: 'BoxFitness',
  mixed_martial_arts: 'MartialArts',
  meditation: 'Meditation',
  mobility: 'Yoga',
  golf: 'Golf',
  tennis: 'Tennis',
  soccer: 'Soccer',
  american_football: 'Football',
  basketball: 'Basketball',
  baseball: 'Baseball',
  volleyball: 'Volleyball',
  kitesurfing: 'Kitesurf',
  wakeboarding: 'Wakeboard',
  water_skiing: 'WaterSki',
  multisport: 'Multisport',
  jump_rope: 'Workout',
  training: 'Workout',
  fitness_equipment: 'Workout'
}

const FIT_CYCLING_MAP: Record<string, string> = {
  spin: 'VirtualRide',
  indoor_cycling: 'VirtualRide',
  virtual_activity: 'VirtualRide',
  mountain: 'MountainBikeRide',
  downhill: 'MountainBikeRide',
  gravel_cycling: 'GravelRide',
  e_bike_fitness: 'EBikeRide',
  e_bike_mountain: 'EMountainBikeRide'
}

const FIT_RUNNING_MAP: Record<string, string> = {
  trail: 'TrailRun',
  virtual_activity: 'VirtualRun'
}

/** What is done in a gym, where the sport only says `training` or `fitness_equipment`. */
const FIT_TRAINING_MAP: Record<string, string> = {
  strength_training: 'WeightTraining',
  flexibility_training: 'Yoga',
  yoga: 'Yoga',
  pilates: 'Pilates',
  hiit: 'HIIT',
  amrap: 'HIIT',
  emom: 'HIIT',
  tabata: 'HIIT',
  elliptical: 'Elliptical',
  stair_climbing: 'StairStepper',
  indoor_rowing: 'Rowing',
  treadmill: 'Run',
  indoor_running: 'Run',
  indoor_walking: 'Walk',
  spin: 'VirtualRide',
  indoor_cycling: 'VirtualRide',
  indoor_climbing: 'RockClimbing',
  bouldering: 'RockClimbing'
}

/** FIT values that name no sport. `activity` is what a file without a session summary gets. */
const NAMELESS_FIT_SPORTS = new Set(['', 'generic', 'activity', 'other', 'all', 'transition'])

/** A FIT name as people read it: `horseback_riding` is `Horseback Riding`. */
const readableFitName = (name: string) =>
  name.replace(/_+/g, ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase())

const fitName = (value: unknown) =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')

/** Our type for the `sport` and `sub_sport` of a FIT session. */
export function normalizeFitSport(sport: unknown, subSport?: unknown): string {
  const name = fitName(sport)
  const detail = fitName(subSport)

  // A sport or a sub sport, such as `wheelchair_push_run` or the `hand_cycling` of `cycling`
  const adaptive = adaptiveType(`${detail} ${name}`)
  if (adaptive) return adaptive

  const snowSport = normalizeSnowSport(`${detail}_${name}`)
  if (snowSport) return snowSport

  if (name === 'cycling') return FIT_CYCLING_MAP[detail] ?? 'Ride'
  if (name === 'running') return FIT_RUNNING_MAP[detail] ?? 'Run'
  if (name === 'swimming') return 'Swim'
  if (['training', 'fitness_equipment', 'generic', ''].includes(name) && FIT_TRAINING_MAP[detail]) {
    return FIT_TRAINING_MAP[detail]
  }
  if (FIT_SPORT_MAP[name]) return FIT_SPORT_MAP[name]
  // Sports that the profile of the parser does not know arrive as a number.
  if (NAMELESS_FIT_SPORTS.has(name) || !/^[a-z][a-z_]*$/.test(name)) return 'Other'
  return readableFitName(name)
}

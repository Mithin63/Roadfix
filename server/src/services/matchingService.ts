import { db } from './db';
import { BreakdownProblem, VehicleCategory } from '../types';
import {
  calculateRouteAndEta,
  estimateRoadDistanceAndEta,
  getGpsFreshnessStatus
} from './routingService';

export interface MechanicMatchResult {
  mechanicId: string;
  name: string;
  avatar: string;
  workshopName: string;
  experienceYears: number;
  rating: number;
  reviewCount: number;
  isVerified: boolean;
  distanceKm: number;
  straightLineDistanceKm: number;
  roadDistanceKm: number;
  distanceSource: 'routing_service' | 'haversine_estimate';
  etaMinutes: number;
  etaSource: 'routing_service' | 'haversine_estimate';
  baseServiceFee: number;
  hourlyRate: number;
  matchingScore: number;
  knnDistance: number;
  skills: string[];
  equipment: string[];
  supportedVehicleTypes: string[];
  matchedEquipment: string[];
  missingEquipment: string[];
  matchedSkills: string[];
  isBusy: boolean;
  isWithinRadius: boolean;
  supportsVehicle: boolean;
  gpsStatus: 'live' | 'stale' | 'disconnected';
  lastLocationUpdatedAt?: string;
  isFallback: boolean;
  fallbackReason?: string;
}

export interface MatchingOutcome {
  matches: MechanicMatchResult[];
  fallbackApplied: boolean;
  fallbackReason?: string;
  suggestions: string[];
  counts: {
    totalMechanics: number;
    onlineMechanics: number;
    busyMechanics: number;
    suitableMechanics: number;
  };
}

const PROBLEM_SKILL_KEYWORDS: Record<string, string[]> = {
  vehicle_wont_start: ['start', 'ignition', 'starter', 'battery', 'electrical', 'engine'],
  flat_tyre: ['tyre', 'tire', 'puncture', 'wheel', 'tube'],
  battery_dead: ['battery', 'jump', 'alternator', 'electrical', 'starter'],
  engine_problem: ['engine', 'ecu', 'obd', 'diagnostic', 'clutch', 'spark', 'misfire'],
  brake_problem: ['brake', 'caliper', 'bleed', 'pad', 'suspension'],
  overheating: ['coolant', 'radiator', 'overheat', 'cooling', 'hose', 'engine'],
  fuel_problem: ['fuel', 'petrol', 'diesel', 'pump', 'priming'],
  electrical_problem: ['electrical', 'wiring', 'fuse', 'alternator', 'starter', 'ecu', 'light'],
  accident_damage: ['accident', 'body', 'tow', 'towing', 'recovery', 'bumper', 'suspension'],
  key_lock_problem: ['key', 'lock', 'lockout', 'fob'],
  towing: ['tow', 'towing', 'flatbed', 'recovery', 'winch'],
  other: ['diagnostic', 'repair', 'inspection', 'mechanic']
};

function matchesTextToken(haystack: string[], needle: string): boolean {
  const n = needle.toLowerCase();
  const nTokens = n.split(/[\s/_-]+/).filter(t => t.length >= 3);
  return haystack.some(item => {
    const h = item.toLowerCase();
    if (h.includes(n) || n.includes(h)) return true;
    return nTokens.some(tok => h.includes(tok));
  });
}

export async function findMatchingMechanics(params: {
  customerLat: number;
  customerLng: number;
  vehicleType: VehicleCategory;
  problemType: BreakdownProblem;
  problemTypes?: BreakdownProblem[];
  requiredEquipment: string[];
  maxRadiusKm?: number;
  k?: number;
}): Promise<MatchingOutcome> {
  const {
    customerLat,
    customerLng,
    vehicleType,
    problemType,
    problemTypes,
    requiredEquipment,
    maxRadiusKm,
    k = 5
  } = params;

  const allMechanics = db.getAllMechanics();
  const selectedProblems: BreakdownProblem[] =
    problemTypes && problemTypes.length > 0 ? problemTypes : [problemType || 'other'];

  const skillKeywords = Array.from(
    new Set(
      selectedProblems.flatMap(pt => [
        ...(PROBLEM_SKILL_KEYWORDS[pt] || []),
        ...pt.split('_').filter(w => w.length >= 3)
      ])
    )
  );

  let onlineCount = 0;
  let busyCount = 0;

  const suitable: MechanicMatchResult[] = [];
  const fallbacks: MechanicMatchResult[] = [];

  for (const item of allMechanics) {
    const profile = item.profile;
    if (!profile.isOnline) continue;
    onlineCount++;

    // Never allocate a mechanic who is currently busy on an active repair/dispatch
    const activeJob = db.getActiveBookingForMechanic(item.id);
    if (activeJob) {
      busyCount++;
      continue;
    }

    const mechLat = profile.currentLat;
    const mechLng = profile.currentLng;
    if (typeof mechLat !== 'number' || typeof mechLng !== 'number' || !Number.isFinite(mechLat) || !Number.isFinite(mechLng)) continue;

    const est = estimateRoadDistanceAndEta(mechLat, mechLng, customerLat, customerLng);
    const serviceRadius = maxRadiusKm || profile.serviceRadiusKm || 15;
    const isWithinRadius = est.straightLineDistanceKm <= serviceRadius;
    const supportsVehicle = profile.supportedVehicleTypes.includes(vehicleType);

    // Equipment matching
    const matchedEquipment = requiredEquipment.filter(eq =>
      matchesTextToken(profile.equipment || [], eq)
    );
    const missingEquipment = requiredEquipment.filter(
      eq => !matchedEquipment.includes(eq)
    );
    const equipmentMatchRatio =
      requiredEquipment.length > 0 ? matchedEquipment.length / requiredEquipment.length : 1;

    // Skill matching
    const matchedSkills = (profile.skills || []).filter(skill => {
      const s = skill.toLowerCase();
      return skillKeywords.some(kw => s.includes(kw));
    });
    const skillMatchRatio =
      skillKeywords.length > 0 ? Math.min(1, matchedSkills.length / Math.min(3, selectedProblems.length * 2)) : 1;

    // K-NN normalized feature distance (lower = better match)
    const normDist = Math.min(1, est.roadDistanceKm / Math.max(serviceRadius * 1.5, 1));
    const vehScore = supportsVehicle ? 1 : 0;
    const ratingNorm = Math.min(1, (profile.rating || 4.0) / 5);
    const expNorm = Math.min(1, (profile.experienceYears || 0) / 10);
    const verifiedNorm = profile.isVerified ? 1 : 0;

    const knnSquared =
      0.35 * Math.pow(normDist, 2) +
      0.25 * Math.pow(1 - equipmentMatchRatio, 2) +
      0.15 * Math.pow(1 - skillMatchRatio, 2) +
      0.10 * Math.pow(1 - vehScore, 2) +
      0.10 * Math.pow(1 - ratingNorm, 2) +
      0.03 * Math.pow(1 - expNorm, 2) +
      0.02 * Math.pow(1 - verifiedNorm, 2);

    const knnDistance = Math.round(Math.sqrt(knnSquared) * 1000) / 1000;
    const matchingScore = Math.max(0, Math.round((1 - knnDistance) * 1000) / 10);

    const gpsStatus = getGpsFreshnessStatus(profile.lastLocationUpdatedAt);

    const reasons: string[] = [];
    if (!isWithinRadius) {
      reasons.push(`Outside ${serviceRadius} km service radius (${est.straightLineDistanceKm} km away)`);
    }
    if (!supportsVehicle) {
      reasons.push(`Does not list ${vehicleType} as primary vehicle type`);
    }
    if (missingEquipment.length > 0 && requiredEquipment.length > 0 && matchedEquipment.length === 0) {
      reasons.push(`Missing required equipment: ${missingEquipment.slice(0, 2).join(', ')}`);
    }

    const candidate: MechanicMatchResult = {
      mechanicId: item.id,
      name: item.name,
      avatar: item.avatar,
      workshopName: profile.workshopName,
      experienceYears: profile.experienceYears,
      rating: profile.rating,
      reviewCount: profile.reviewCount,
      isVerified: profile.isVerified,
      distanceKm: est.roadDistanceKm,
      straightLineDistanceKm: est.straightLineDistanceKm,
      roadDistanceKm: est.roadDistanceKm,
      distanceSource: est.distanceSource,
      etaMinutes: est.etaMinutes,
      etaSource: est.etaSource,
      baseServiceFee: profile.baseServiceFee,
      hourlyRate: profile.hourlyRate,
      matchingScore,
      knnDistance,
      skills: profile.skills,
      equipment: profile.equipment,
      supportedVehicleTypes: profile.supportedVehicleTypes,
      matchedEquipment,
      missingEquipment,
      matchedSkills,
      isBusy: false,
      isWithinRadius,
      supportsVehicle,
      gpsStatus,
      lastLocationUpdatedAt: profile.lastLocationUpdatedAt,
      isFallback: reasons.length > 0,
      fallbackReason: reasons.length > 0 ? reasons.join('; ') : undefined
    };

    if (isWithinRadius && supportsVehicle && (requiredEquipment.length === 0 || equipmentMatchRatio >= 0.34)) {
      suitable.push(candidate);
    } else if (est.straightLineDistanceKm <= 60) {
      fallbacks.push(candidate);
    }
  }

  suitable.sort((a, b) => a.knnDistance - b.knnDistance);
  fallbacks.sort((a, b) => a.knnDistance - b.knnDistance);

  let selected: MechanicMatchResult[];
  let fallbackApplied = false;
  let fallbackReason: string | undefined;
  const suggestions: string[] = [];

  if (suitable.length > 0) {
    selected = suitable.slice(0, k);
  } else if (fallbacks.length > 0) {
    fallbackApplied = true;
    selected = fallbacks.slice(0, k);
    fallbackReason =
      'No mechanic met all exact radius, vehicle, and equipment criteria. Showing nearest available fallback mechanics with suitability notes.';
    suggestions.push('Review missing equipment warnings before confirming dispatch.');
    suggestions.push('Alternatively, use SOS / Towing Assistance if specialized recovery is needed.');
  } else {
    selected = [];
    fallbackApplied = true;
    if (onlineCount === 0) {
      fallbackReason = 'All mechanics are currently offline.';
      suggestions.push('Use Emergency SOS or Highway Patrol (1033 / 112) for immediate roadside safety.');
    } else if (busyCount === onlineCount) {
      fallbackReason = 'All online mechanics are currently busy on active breakdowns.';
      suggestions.push('Retry in a few minutes or contact SOS helpline for urgent towing.');
    } else {
      fallbackReason = 'No available mechanics found within 60 km of your location.';
      suggestions.push('Verify your GPS coordinates or pin a nearby city/highway landmark.');
    }
  }

  // Enrich top-K selected mechanics with real routing distance & ETA when routing service is configured
  if (process.env.ROUTING_API_URL?.trim() && selected.length > 0) {
    await Promise.all(
      selected.map(async (m) => {
        const prof = db.getMechanicProfile(m.mechanicId);
        if (!prof || typeof prof.currentLat !== 'number' || typeof prof.currentLng !== 'number') return;
        const route = await calculateRouteAndEta(prof.currentLat, prof.currentLng, customerLat, customerLng);
        m.straightLineDistanceKm = route.straightLineDistanceKm;
        m.roadDistanceKm = route.roadDistanceKm;
        m.distanceKm = route.roadDistanceKm;
        m.distanceSource = route.distanceSource;
        m.etaMinutes = route.etaMinutes;
        m.etaSource = route.etaSource;
      })
    );
  }

  return {
    matches: selected,
    fallbackApplied,
    fallbackReason,
    suggestions,
    counts: {
      totalMechanics: allMechanics.length,
      onlineMechanics: onlineCount,
      busyMechanics: busyCount,
      suitableMechanics: suitable.length
    }
  };
}

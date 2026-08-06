#!/usr/bin/env python3
import argparse
import json
import math
import sys

import cv2
import numpy as np


def detect_largest_face(gray_img):
    cascade = cv2.CascadeClassifier(
        cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
    )
    faces = cascade.detectMultiScale(gray_img, scaleFactor=1.1, minNeighbors=5, minSize=(40, 40))
    if len(faces) == 0:
        return None
    largest = max(faces, key=lambda rect: rect[2] * rect[3])
    x, y, w, h = largest
    return gray_img[y : y + h, x : x + w]


def normalized(value):
    if value is None or isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
        return 0.0
    return max(0.0, min(1.0, float(value)))


def orb_similarity(a, b):
    orb = cv2.ORB_create(500)
    kp1, des1 = orb.detectAndCompute(a, None)
    kp2, des2 = orb.detectAndCompute(b, None)
    if des1 is None or des2 is None:
        return 0.0

    matcher = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=False)
    matches = matcher.knnMatch(des1, des2, k=2)
    good = 0
    for pair in matches:
        if len(pair) < 2:
            continue
        m, n = pair
        if m.distance < 0.75 * n.distance:
            good += 1
    denom = max(len(des1), len(des2), 1)
    return normalized(good / denom)


def estimate_liveness(face_gray, face_color):
    laplacian_var = float(cv2.Laplacian(face_gray, cv2.CV_64F).var())
    sharpness_score = normalized(laplacian_var / 120.0)

    contrast = float(face_gray.std())
    contrast_score = normalized((contrast - 18.0) / 42.0)

    edges = cv2.Canny(face_gray, 80, 180)
    edge_density = float(np.count_nonzero(edges)) / float(edges.size or 1)
    edge_score = normalized((edge_density - 0.035) / 0.12)

    saturation_score = 0.5
    if face_color is not None:
        hsv = cv2.cvtColor(face_color, cv2.COLOR_BGR2HSV)
        saturation = float(hsv[:, :, 1].mean())
        saturation_score = normalized((saturation - 18.0) / 70.0)

    liveness_score = normalized(
        0.35 * sharpness_score
        + 0.25 * contrast_score
        + 0.20 * edge_score
        + 0.20 * saturation_score
    )

    return {
        "score": round(liveness_score, 4),
        "sharpnessScore": round(sharpness_score, 4),
        "contrastScore": round(contrast_score, 4),
        "edgeDensityScore": round(edge_score, 4),
        "saturationScore": round(saturation_score, 4),
        "laplacianVariance": round(laplacian_var, 4),
        "contrast": round(contrast, 4),
        "edgeDensity": round(edge_density, 4),
    }


def main():
    parser = argparse.ArgumentParser(description="OpenCV face verification")
    parser.add_argument("--reference", required=True)
    parser.add_argument("--probe", required=True)
    parser.add_argument("--threshold", type=float, default=0.75)
    parser.add_argument("--require-liveness", action="store_true")
    parser.add_argument("--liveness-threshold", type=float, default=0.55)
    args = parser.parse_args()

    ref_img = cv2.imread(args.reference)
    probe_img = cv2.imread(args.probe)
    if ref_img is None:
        print(json.dumps({"error": f"Unable to read reference image: {args.reference}"}))
        return 1
    if probe_img is None:
        print(json.dumps({"error": f"Unable to read probe image: {args.probe}"}))
        return 1

    ref_gray = cv2.cvtColor(ref_img, cv2.COLOR_BGR2GRAY)
    probe_gray = cv2.cvtColor(probe_img, cv2.COLOR_BGR2GRAY)

    ref_face = detect_largest_face(ref_gray)
    probe_face = detect_largest_face(probe_gray)
    if ref_face is None or probe_face is None:
        print(json.dumps({"error": "Face not detected in one or both images"}))
        return 1

    probe_face_color = None
    probe_face_rects = cv2.CascadeClassifier(
        cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
    ).detectMultiScale(probe_gray, scaleFactor=1.1, minNeighbors=5, minSize=(40, 40))
    if len(probe_face_rects) > 0:
        x, y, w, h = max(probe_face_rects, key=lambda rect: rect[2] * rect[3])
        probe_face_color = probe_img[y : y + h, x : x + w]

    ref_face = cv2.resize(ref_face, (128, 128))
    probe_face = cv2.resize(probe_face, (128, 128))
    if probe_face_color is not None:
        probe_face_color = cv2.resize(probe_face_color, (128, 128))

    hist_ref = cv2.calcHist([ref_face], [0], None, [256], [0, 256])
    hist_probe = cv2.calcHist([probe_face], [0], None, [256], [0, 256])
    hist_ref = cv2.normalize(hist_ref, hist_ref).flatten()
    hist_probe = cv2.normalize(hist_probe, hist_probe).flatten()
    hist_corr = cv2.compareHist(hist_ref, hist_probe, cv2.HISTCMP_CORREL)
    hist_score = normalized((hist_corr + 1.0) / 2.0)

    template_corr = cv2.matchTemplate(ref_face, probe_face, cv2.TM_CCOEFF_NORMED)[0][0]
    template_score = normalized((template_corr + 1.0) / 2.0)

    orb_score = orb_similarity(ref_face, probe_face)

    final_score = normalized(0.45 * hist_score + 0.35 * template_score + 0.20 * orb_score)
    is_match = final_score >= args.threshold
    liveness = estimate_liveness(probe_face, probe_face_color)
    liveness["threshold"] = args.liveness_threshold
    liveness["isLive"] = liveness["score"] >= args.liveness_threshold

    if args.require_liveness and not liveness["isLive"]:
        is_match = False

    print(
        json.dumps(
            {
                "provider": "OPENCV",
                "score": round(final_score, 4),
                "isMatch": is_match,
                "liveness": liveness,
                "details": {
                    "threshold": args.threshold,
                    "histogramScore": round(hist_score, 4),
                    "templateScore": round(template_score, 4),
                    "orbScore": round(orb_score, 4),
                },
            }
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

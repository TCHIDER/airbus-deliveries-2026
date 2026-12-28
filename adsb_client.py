import os
import requests

BASE = "https://gateway.adsbexchange.com/api/aircraft/v2"

class ADSBExchangeClient:
    def __init__(self, api_key=None):
        self.api_key = api_key or os.getenv("ADSB_API_KEY")

    def _headers(self):
        h = {"Accept": "application/json"}
        if self.api_key:
            h["api-auth"] = self.api_key
        return h

    def fetch_near(self, lat, lon, dist_nm=100):
        url = f"{BASE}/lat/{lat}/lon/{lon}/dist/{dist_nm}"
        r = requests.get(url, headers=self._headers(), timeout=30)
        r.raise_for_status()
        return r.json().get("ac", [])

    def fetch_by_icao(self, icao):
        url = f"{BASE}/icao/{icao}"
        r = requests.get(url, headers=self._headers(), timeout=30)
        r.raise_for_status()
        return r.json().get("ac", [])

    def fetch_all(self):
        url = f"{BASE}/all"
        r = requests.get(url, headers=self._headers(), timeout=60)
        r.raise_for_status()
        return r.json().get("ac", [])

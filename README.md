# the4rifts

The app is called **UrbanLens**: https://rayyy-figgdyy.github.io/the4rifts/

A map of Singapore that divides the island into 1 km × 1 km squares and flags squares that miss two targets:

- **Greenery:** at least 50% of the square, counting ground-level, rooftop and vertical greenery.
- **Temperature:** daily maximum of 32°C or lower.

Clicking a square shows its temperature, humidity, greenery, building volume and traffic, a simulation of how much cooler it would get with more greenery, and recommended interventions.

Built for the HackRift hackathon.

**Try it:** https://rayyy-figgdyy.github.io/the4rifts/

## Repo layout

- `backend/`: Python data pipeline, AI models and FastAPI server.
- `frontend/`: React + MapLibre web app.
- `docs/PLAN.md`: phased build plan and progress.
- `.kiro/steering/project.md`: project context for Kiro sessions (goals, data sources, conventions).

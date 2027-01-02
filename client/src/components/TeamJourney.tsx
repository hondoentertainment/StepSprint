import { useTranslation } from "react-i18next";
import { arrivalDate, progressOn, routeFor, routeLength } from "../journey";
import type { Challenge, TeamEntry } from "../types";
import { todayInTimezone } from "../utils";

type Props = {
  challenge: Challenge;
  teams: TeamEntry[];
  userTeamName: string | null;
};

/** Every team on the same long-distance route, moved along by the steps they log. */
export function TeamJourney({ challenge, teams, userTeamName }: Props) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? undefined;
  const number = (value: number) => Math.round(value).toLocaleString(locale);
  const walkers = teams.filter((team) => team.teamId !== "unassigned");
  if (walkers.length === 0) return null;

  const route = routeFor(challenge);
  const length = routeLength(route);
  const end = route.stops[route.stops.length - 1].name;
  const mine = walkers.find((team) => team.teamName === userTeamName);
  const myProgress = mine && progressOn(route, mine.totalSteps);
  const arrival = mine && arrivalDate(route, mine.totalSteps, challenge, todayInTimezone(challenge.timezone));

  return (
    <section className="journey" aria-labelledby="journey-title">
      <h3 id="journey-title">{t(`journey.routes.${route.id}`)}</h3>
      <p className="journey-route">
        {t("journey.route", { start: route.start, end, km: number(length) })}
      </p>
      {myProgress && (
        <p className="journey-mine" role="status">
          {myProgress.next ? (
            <>
              <strong>
                {t("journey.next", { stop: myProgress.next.name, km: number(Math.ceil(myProgress.next.km - myProgress.km)) })}
              </strong>{" "}
              {t("journey.stepsLeft", { steps: number(myProgress.stepsToNext) })}
              {arrival &&
                ` ${t("journey.arrival", {
                  end,
                  date: new Date(arrival).toLocaleDateString(locale, { month: "long", day: "numeric", timeZone: "UTC" }),
                })}`}
            </>
          ) : (
            <strong>{t("journey.arrived", { end })}</strong>
          )}
        </p>
      )}
      <ol className="journey-teams">
        {walkers.map((team) => {
          const progress = progressOn(route, team.totalSteps);
          return (
            <li key={team.teamId} className={team === mine ? "journey-team journey-team-mine" : "journey-team"}>
              <div className="journey-team-line">
                <span className="journey-team-name">{team.teamName}</span>
                <span>
                  {progress.at === route.start
                    ? t("journey.leaving", { km: number(progress.km), stop: route.start })
                    : t("journey.passed", { km: number(progress.km), stop: progress.at })}
                </span>
              </div>
              <div className="journey-track" aria-hidden>
                <div className="journey-walked" style={{ width: `${progress.percent}%` }} />
                {route.stops.map((stop) => (
                  <span key={stop.name} className="journey-stop" style={{ left: `${(stop.km / length) * 100}%` }} title={stop.name} />
                ))}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="journey-note">{t("journey.note")}</p>
    </section>
  );
}

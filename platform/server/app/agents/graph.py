"""Compiled seven-agent LangGraph StateGraph with conditional routing & repair caps."""

from langgraph.graph import END, START, StateGraph

from app.agents.nodes import AgentRuntimeDeps, build_agent_nodes
from app.agents.state import TravelGraphState


def build_travel_graph(deps: AgentRuntimeDeps):
    """Compile the seven-agent workflow graph over shared TravelGraphState."""
    nodes = build_agent_nodes(deps)
    graph = StateGraph(TravelGraphState)

    for name, fn in nodes.items():
        graph.add_node(name, fn)

    graph.add_edge(START, "travel_orchestrator")
    graph.add_edge("travel_orchestrator", "preference_agent")
    graph.add_edge("preference_agent", "destination_research_agent")
    graph.add_edge("destination_research_agent", "context_intelligence_agent")

    def _route_after_context(state: TravelGraphState) -> str:
        if state.get("mode") == "discover":
            return "recommendation_agent"
        return "itinerary_planning_agent"

    graph.add_conditional_edges(
        "context_intelligence_agent",
        _route_after_context,
        {
            "recommendation_agent": "recommendation_agent",
            "itinerary_planning_agent": "itinerary_planning_agent",
        },
    )

    graph.add_edge("recommendation_agent", END)
    graph.add_edge("itinerary_planning_agent", "validation_agent")

    def _route_after_validation(state: TravelGraphState) -> str:
        if state.get("validation_passed", False):
            return END
        # Maximum 2 repair iterations before deterministic cost/exclusion fallback
        if state.get("retry_count", 0) < 2 and deps.openrouter.is_available:
            return "itinerary_planning_agent"
        return "deterministic_fallback"

    graph.add_conditional_edges(
        "validation_agent",
        _route_after_validation,
        {
            END: END,
            "itinerary_planning_agent": "itinerary_planning_agent",
            "deterministic_fallback": "deterministic_fallback",
        },
    )
    graph.add_edge("deterministic_fallback", END)

    return graph.compile()

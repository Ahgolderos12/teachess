from teachess.engine import scoring


def test_game_rating_compares_the_play_with_what_is_usual_at_that_rating():
    assert scoring.game_rating(74.0, 1000, 30) == 1000  # the usual accuracy at 1000
    assert scoring.game_rating(84.0, 1000, 30) == 1500
    assert scoring.game_rating(64.0, 1000, 30) == 500
    assert scoring.game_rating(20.0, 1000, 30) == 100  # never below the lowest rating
    assert scoring.game_rating(84.0, 1000, 5) is None  # too few moves
    assert scoring.game_rating(84.0, None, 30) is None
    assert scoring.game_rating(None, 1000, 30) is None
